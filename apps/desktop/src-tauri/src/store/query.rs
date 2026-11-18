//! Read side: resolution selection, downsampling, gaps and top consumers.
//! Works on any connection; callers pass a read-only one.

use rusqlite::{Connection, OptionalExtension, params};

use super::types::{
    DiskUsageRecord, DiskUsageSnapshot, GapKind, GapSegment, GroupBy, LiveSnapshot, LoginItemKind,
    LoginItemRecord, PowerEventKind, ProcessMetric, Resolution, SeriesPoint, SeriesRequest,
    SeriesResponse, SeriesTarget, TopEntry, TopMetric, TopRequest,
};
use super::{HOUR_MS, MINUTE_MS, StoreError, StoreResult};

pub const MAX_POINTS: i64 = 2000;
const RAW_MAX_RANGE_MS: i64 = 2 * HOUR_MS;
const MINUTE_MAX_RANGE_MS: i64 = 7 * 24 * HOUR_MS;
const RAW_RETENTION_MS: i64 = 48 * HOUR_MS;
const MINUTE_RETENTION_MS: i64 = 30 * 24 * HOUR_MS;

/// Picks the table for a window. Length decides first (<= 2h raw, <= 7d
/// 1-minute, else 1-hour); a window that starts before a table's retention
/// falls through to the next coarser one, since raw rows are gone by then.
pub fn pick_resolution(from: i64, to: i64, now: i64) -> Resolution {
    let length = to - from;
    if length <= RAW_MAX_RANGE_MS && from >= now - RAW_RETENTION_MS {
        Resolution::Raw
    } else if length <= MINUTE_MAX_RANGE_MS && from >= now - MINUTE_RETENTION_MS {
        Resolution::Minute
    } else {
        Resolution::Hour
    }
}

fn native_step(resolution: Resolution) -> i64 {
    match resolution {
        Resolution::Raw => 1,
        Resolution::Minute => MINUTE_MS,
        Resolution::Hour => HOUR_MS,
    }
}

/// Bucket width that keeps the series within `MAX_POINTS`, a multiple of the
/// table's own step.
fn bucket_width(resolution: Resolution, from: i64, to: i64) -> i64 {
    let step = native_step(resolution);
    let wanted = ((to - from) + MAX_POINTS - 1) / MAX_POINTS;
    let width = wanted.max(step);
    (width + step - 1) / step * step
}

fn rollup_table(resolution: Resolution, system: bool) -> &'static str {
    match (resolution, system) {
        (Resolution::Minute, true) => "system_rollup_1m",
        (Resolution::Hour, true) => "system_rollup_1h",
        (Resolution::Minute, false) => "process_rollup_1m",
        (_, false) => "process_rollup_1h",
        (Resolution::Raw, true) => "system_sample",
    }
}

fn validate_range(from: i64, to: i64) -> StoreResult<()> {
    if to <= from {
        return Err(StoreError::Invalid(
            "range end must be after its start".into(),
        ));
    }
    Ok(())
}

pub fn query_series(
    conn: &Connection,
    request: &SeriesRequest,
    now_ms: i64,
) -> StoreResult<SeriesResponse> {
    let (from, to) = (request.from_ms as i64, request.to_ms as i64);
    validate_range(from, to)?;
    let resolution = pick_resolution(from, to, now_ms);
    let width = bucket_width(resolution, from, to);
    let step = native_step(resolution);
    let window = Window {
        from: from / step * step,
        to,
        width,
        id: match &request.target {
            SeriesTarget::Process { identity_id, .. } => i64::from(*identity_id),
            _ => 0,
        },
        key: match &request.target {
            SeriesTarget::App { app_group, .. } => app_group.clone(),
            _ => String::new(),
        },
    };

    // (table, per-point average expression, per-point maximum expression, id filter)
    let (table, avg_expr, max_expr, filter) = match (&request.target, resolution) {
        (SeriesTarget::System { metric }, Resolution::Raw) => {
            let c = metric.column();
            (
                "system_sample".to_string(),
                c.to_string(),
                c.to_string(),
                "",
            )
        }
        (SeriesTarget::System { metric }, _) => {
            let c = metric.column();
            (
                rollup_table(resolution, true).to_string(),
                format!(
                    "SUM({c}_avg * samples) * 1.0 / NULLIF(SUM(CASE WHEN {c}_avg IS NOT NULL THEN samples END), 0)"
                ),
                format!("MAX({c}_max)"),
                "",
            )
        }
        (SeriesTarget::Process { metric, .. }, Resolution::Raw) => {
            let c = raw_process_column(*metric);
            (
                "process_sample".to_string(),
                c.to_string(),
                c.to_string(),
                "AND identity_id = :id",
            )
        }
        (SeriesTarget::Process { metric, .. }, _) => {
            let (sum, max) = rollup_process_columns(*metric);
            (
                rollup_table(resolution, false).to_string(),
                format!("SUM({sum}) * 1.0 / SUM(samples)"),
                format!("MAX({max})"),
                "AND identity_id = :id",
            )
        }
        // Several processes: first sum them per tick (or per rollup bucket),
        // then treat that sum like a single series.
        (SeriesTarget::App { metric, .. } | SeriesTarget::AllProcesses { metric }, _) => {
            let members = match &request.target {
                SeriesTarget::App { .. } => {
                    "AND COALESCE(i.app_group, i.name) = :key \
                     AND NOT (i.exe_path = '' AND i.name = 'other')"
                }
                _ => "",
            };
            if resolution == Resolution::Raw {
                let c = raw_process_column(*metric);
                (
                    format!(
                        "(SELECT r.ts AS ts, SUM(r.{c}) AS v FROM process_sample r \
                         JOIN process_identity i ON i.id = r.identity_id \
                         WHERE r.ts >= :from AND r.ts < :to {members} GROUP BY r.ts)"
                    ),
                    "v".to_string(),
                    "v".to_string(),
                    "",
                )
            } else {
                let (sum, max) = rollup_process_columns(*metric);
                let rollup = rollup_table(resolution, false);
                (
                    format!(
                        "(SELECT r.bucket AS bucket, SUM(r.{sum}) * 1.0 / MAX(r.samples) AS a, \
                         SUM(r.{max}) AS m, MAX(r.samples) AS samples FROM {rollup} r \
                         JOIN process_identity i ON i.id = r.identity_id \
                         WHERE r.bucket >= :from AND r.bucket < :to {members} GROUP BY r.bucket)"
                    ),
                    "SUM(a * samples) * 1.0 / SUM(samples)".to_string(),
                    "MAX(m)".to_string(),
                    "",
                )
            }
        }
    };

    let (points, bucket_ms) = if resolution == Resolution::Raw {
        let count_sql =
            format!("SELECT COUNT(*) FROM {table} WHERE ts >= :from AND ts < :to {filter}");
        let count: i64 = query_with_window(conn, &count_sql, &window, |row| row.get(0))?
            .into_iter()
            .next()
            .unwrap_or(0);
        if count <= MAX_POINTS {
            let sql = format!(
                "SELECT ts, {avg_expr}, {max_expr} FROM {table} \
                 WHERE ts >= :from AND ts < :to {filter} ORDER BY ts"
            );
            (query_with_window(conn, &sql, &window, point_from_row)?, 0)
        } else {
            let sql = format!(
                "SELECT ts / :width * :width AS b, AVG({avg_expr}), MAX({max_expr}) FROM {table} \
                 WHERE ts >= :from AND ts < :to {filter} GROUP BY b ORDER BY b"
            );
            (
                query_with_window(conn, &sql, &window, point_from_row)?,
                width,
            )
        }
    } else {
        let sql = format!(
            "SELECT bucket / :width * :width AS b, {avg_expr}, {max_expr} FROM {table} \
             WHERE bucket >= :from AND bucket < :to {filter} GROUP BY b ORDER BY b"
        );
        (
            query_with_window(conn, &sql, &window, point_from_row)?,
            width,
        )
    };

    Ok(SeriesResponse {
        resolution,
        bucket_ms: bucket_ms as f64,
        points: points.into_iter().flatten().collect(),
        gaps: gaps_in_range(conn, from, to)?,
    })
}

fn raw_process_column(metric: ProcessMetric) -> &'static str {
    match metric {
        ProcessMetric::Cpu => "cpu_pct",
        ProcessMetric::Memory => "mem_bytes",
        ProcessMetric::Energy => "energy",
    }
}

/// (sum over the bucket's samples, maximum) for a process rollup row. Both are
/// expressions over one row, written so they can be prefixed with a table alias.
fn rollup_process_columns(metric: ProcessMetric) -> (&'static str, &'static str) {
    match metric {
        ProcessMetric::Cpu => ("cpu_avg * samples", "cpu_max"),
        ProcessMetric::Memory => ("mem_avg * samples", "mem_max"),
        ProcessMetric::Energy => ("energy_sum", "energy_sum / samples"),
    }
}

struct Window {
    from: i64,
    to: i64,
    width: i64,
    id: i64,
    key: String,
}

/// Runs `sql`, binding only the named parameters it mentions.
fn query_with_window<T>(
    conn: &Connection,
    sql: &str,
    window: &Window,
    map: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> StoreResult<Vec<T>> {
    let candidates: [(&str, &dyn rusqlite::ToSql); 5] = [
        (":key", &window.key),
        (":from", &window.from),
        (":to", &window.to),
        (":width", &window.width),
        (":id", &window.id),
    ];
    let used: Vec<(&str, &dyn rusqlite::ToSql)> = candidates
        .into_iter()
        .filter(|(name, _)| sql.contains(name))
        .collect();
    let mut statement = conn.prepare_cached(sql)?;
    let rows = statement.query_map(used.as_slice(), map)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Points whose value is NULL (e.g. battery on a desktop) become `None` and are dropped.
fn point_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Option<SeriesPoint>> {
    let ts: i64 = row.get(0)?;
    let avg: Option<f64> = row.get(1)?;
    let max: Option<f64> = row.get(2)?;
    Ok(match (avg, max) {
        (Some(avg), Some(max)) => Some(SeriesPoint {
            ts: ts as f64,
            avg,
            max,
        }),
        _ => None,
    })
}

/// Turns the ordered event log into explicit gap segments. Events that do not
/// fit an open gap (a wake with no sleep, ...) are ignored. A gap still open at
/// the end extends to `horizon`.
pub fn compute_gaps(events: &[(i64, PowerEventKind)], horizon: i64) -> Vec<GapSegment> {
    let mut gaps = Vec::new();
    let mut open: Option<(i64, GapKind)> = None;
    for &(ts, kind) in events {
        match (open, kind) {
            (None, PowerEventKind::Sleep) => open = Some((ts, GapKind::Sleep)),
            (None, PowerEventKind::Pause) => open = Some((ts, GapKind::Paused)),
            (None, PowerEventKind::Stop) => open = Some((ts, GapKind::Stopped)),
            (Some((start, GapKind::Sleep)), PowerEventKind::Wake | PowerEventKind::Start)
            | (Some((start, GapKind::Stopped)), PowerEventKind::Start | PowerEventKind::Wake)
            | (Some((start, GapKind::Paused)), PowerEventKind::Resume) => {
                if let Some((_, gap_kind)) = open {
                    gaps.push(GapSegment {
                        start: start as f64,
                        end: ts as f64,
                        kind: gap_kind,
                    });
                }
                open = None;
            }
            _ => {}
        }
    }
    if let Some((start, kind)) = open {
        gaps.push(GapSegment {
            start: start as f64,
            end: horizon.max(start) as f64,
            kind,
        });
    }
    gaps
}

fn gaps_in_range(conn: &Connection, from: i64, to: i64) -> StoreResult<Vec<GapSegment>> {
    let mut events: Vec<(i64, PowerEventKind)> = Vec::new();
    let before: Option<(i64, String)> = conn
        .query_row(
            "SELECT ts, kind FROM power_event WHERE ts < ?1 ORDER BY ts DESC LIMIT 1",
            [from],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let mut statement = conn.prepare_cached(
        "SELECT ts, kind FROM power_event WHERE ts >= ?1 AND ts <= ?2 ORDER BY ts",
    )?;
    let in_range = statement.query_map(params![from, to], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in before.into_iter().map(Ok).chain(in_range) {
        let (ts, kind) = row?;
        if let Some(kind) = PowerEventKind::parse(&kind) {
            events.push((ts, kind));
        }
    }
    Ok(compute_gaps(&events, to)
        .into_iter()
        .filter(|gap| gap.end > from as f64 && gap.start < to as f64)
        .map(|gap| GapSegment {
            start: gap.start.max(from as f64),
            end: gap.end.min(to as f64),
            kind: gap.kind,
        })
        .collect())
}

pub fn top_consumers(
    conn: &Connection,
    request: &TopRequest,
    now_ms: i64,
) -> StoreResult<Vec<TopEntry>> {
    let (from, to) = (request.from_ms as i64, request.to_ms as i64);
    validate_range(from, to)?;
    let resolution = pick_resolution(from, to, now_ms);
    let raw = resolution == Resolution::Raw;

    let (table, time_column, step) = if raw {
        ("process_sample", "ts", 1)
    } else {
        (
            rollup_table(resolution, false),
            "bucket",
            native_step(resolution),
        )
    };
    let lower = from / step * step;

    // Sum of the metric over every tick, and its per-bucket maximum.
    let (sum_expr, max_expr) = match (raw, request.metric) {
        (true, TopMetric::Cpu) => ("r.cpu_pct", "r.cpu_pct"),
        (true, TopMetric::Memory) => ("r.mem_bytes", "r.mem_bytes"),
        (true, TopMetric::Energy) => ("COALESCE(r.energy, 0)", "0"),
        (false, TopMetric::Cpu) => ("r.cpu_avg * r.samples", "r.cpu_max"),
        (false, TopMetric::Memory) => ("r.mem_avg * r.samples", "r.mem_max"),
        (false, TopMetric::Energy) => ("r.energy_sum", "0"),
    };

    let denominator: Option<f64> = if raw {
        conn.query_row(
            "SELECT COUNT(DISTINCT ts) FROM process_sample WHERE ts >= ?1 AND ts < ?2",
            params![lower, to],
            |row| row.get(0),
        )?
    } else {
        conn.query_row(
            &format!(
                "SELECT SUM(bs) FROM (SELECT MAX(samples) AS bs FROM {table} \
                 WHERE bucket >= ?1 AND bucket < ?2 GROUP BY bucket)"
            ),
            params![lower, to],
            |row| row.get(0),
        )?
    };
    let Some(ticks) = denominator.filter(|ticks| *ticks > 0.0) else {
        return Ok(Vec::new());
    };

    struct Row {
        identity_id: Option<u32>,
        name: String,
        app_group: Option<String>,
        is_other: bool,
        sum: f64,
        max: f64,
    }

    let sql = match request.group_by {
        GroupBy::Process => format!(
            "SELECT r.identity_id, i.name, i.app_group, (i.exe_path = '' AND i.name = 'other'), \
             SUM({sum_expr}), MAX({max_expr}) \
             FROM {table} r JOIN process_identity i ON i.id = r.identity_id \
             WHERE r.{time_column} >= ?1 AND r.{time_column} < ?2 GROUP BY r.identity_id"
        ),
        GroupBy::AppGroup => format!(
            "WITH g AS (SELECT r.{time_column} AS b, COALESCE(i.app_group, i.name) AS k, \
                 MAX(i.exe_path = '' AND i.name = 'other') AS o, \
                 SUM({sum_expr}) AS s, SUM({max_expr}) AS m \
                 FROM {table} r JOIN process_identity i ON i.id = r.identity_id \
                 WHERE r.{time_column} >= ?1 AND r.{time_column} < ?2 GROUP BY b, k) \
             SELECT NULL, k, k, MAX(o), SUM(s), MAX(m) FROM g GROUP BY k"
        ),
    };
    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map(params![lower, to], |row| {
        Ok(Row {
            identity_id: row.get(0)?,
            name: row.get(1)?,
            app_group: row.get(2)?,
            is_other: row.get::<_, i64>(3)? != 0,
            sum: row.get(4)?,
            max: row.get(5)?,
        })
    })?;
    let rows: Vec<Row> = rows.collect::<Result<_, _>>()?;

    let total: f64 = rows.iter().map(|row| row.sum / ticks).sum();
    let mut entries: Vec<TopEntry> = rows
        .into_iter()
        .filter(|row| !row.is_other)
        .map(|row| {
            let avg = row.sum / ticks;
            TopEntry {
                identity_id: row.identity_id,
                name: row.name,
                app_group: row.app_group,
                avg,
                max: (request.metric != TopMetric::Energy).then_some(row.max),
                share: if total > 0.0 { avg / total } else { 0.0 },
            }
        })
        .collect();
    entries.sort_by(|a, b| b.avg.total_cmp(&a.avg).then_with(|| a.name.cmp(&b.name)));
    entries.truncate(request.limit as usize);
    Ok(entries)
}

/// The latest login-item snapshot. `is_new` marks items first seen after the
/// very first snapshot (everything in that one is "new" only trivially).
pub fn list_login_items(conn: &Connection) -> StoreResult<Vec<LoginItemRecord>> {
    let mut statement = conn.prepare(
        "SELECT label, path, kind, enabled, first_seen, \
                first_seen > (SELECT MIN(ts) FROM login_item_snapshot) \
         FROM login_item_snapshot \
         WHERE ts = (SELECT MAX(ts) FROM login_item_snapshot) ORDER BY label",
    )?;
    let rows = statement.query_map([], |row| {
        let kind: String = row.get(2)?;
        Ok(LoginItemRecord {
            label: row.get(0)?,
            path: row.get(1)?,
            kind: LoginItemKind::parse(&kind).unwrap_or(LoginItemKind::BackgroundItem),
            enabled: row.get::<_, i64>(3)? != 0,
            first_seen: row.get::<_, i64>(4)? as f64,
            is_new: row.get::<_, i64>(5)? != 0,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The latest disk snapshot, each folder paired with its size in the snapshot
/// before it.
pub fn latest_disk_usage(conn: &Connection) -> StoreResult<DiskUsageSnapshot> {
    let ts: Option<i64> =
        conn.query_row("SELECT MAX(ts) FROM disk_usage_snapshot", [], |r| r.get(0))?;
    let Some(ts) = ts else {
        return Ok(DiskUsageSnapshot {
            ts: None,
            previous_ts: None,
            entries: Vec::new(),
        });
    };
    let previous_ts: Option<i64> = conn.query_row(
        "SELECT MAX(ts) FROM disk_usage_snapshot WHERE ts < ?1",
        [ts],
        |r| r.get(0),
    )?;
    let mut statement = conn.prepare(
        "SELECT c.path, c.bytes, p.bytes FROM disk_usage_snapshot c \
         LEFT JOIN disk_usage_snapshot p ON p.ts = ?2 AND p.path = c.path \
         WHERE c.ts = ?1 ORDER BY c.bytes IS NULL, c.bytes DESC, c.path",
    )?;
    let entries = statement
        .query_map(params![ts, previous_ts], |row| {
            let bytes: Option<i64> = row.get(1)?;
            let previous: Option<i64> = row.get(2)?;
            Ok(DiskUsageRecord {
                path: row.get(0)?,
                bytes: bytes.map(|b| b as f64),
                no_access: bytes.is_none(),
                previous_bytes: previous.map(|b| b as f64),
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(DiskUsageSnapshot {
        ts: Some(ts as f64),
        previous_ts: previous_ts.map(|t| t as f64),
        entries,
    })
}

/// The newest system sample; `mem_total` is filled in by the caller.
pub fn live_snapshot(conn: &Connection) -> StoreResult<Option<LiveSnapshot>> {
    Ok(conn
        .query_row(
            "SELECT ts, cpu_pct, mem_used, mem_pressure, swap_used, load1, disk_free, \
                    battery_pct, on_ac, thermal_state \
             FROM system_sample ORDER BY ts DESC LIMIT 1",
            [],
            |row| {
                let int = |index: usize| row.get::<_, Option<i64>>(index);
                Ok(LiveSnapshot {
                    ts: row.get::<_, i64>(0)? as f64,
                    cpu_pct: row.get(1)?,
                    mem_used: int(2)?.map(|v| v as f64),
                    mem_total: 0.0,
                    mem_pressure: int(3)?.map(|v| v.clamp(0, 2) as u8),
                    swap_used: int(4)?.map(|v| v as f64),
                    load1: row.get(5)?,
                    disk_free: int(6)?.map(|v| v as f64),
                    battery_pct: row.get(7)?,
                    on_ac: int(8)?.map(|v| v != 0),
                    thermal_state: int(9)?.map(|v| v.clamp(0, 3) as u8),
                })
            },
        )
        .optional()?)
}

pub fn last_sample_ts(conn: &Connection) -> StoreResult<Option<i64>> {
    Ok(conn.query_row("SELECT MAX(ts) FROM system_sample", [], |r| r.get(0))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::identity::IdentityKey;
    use crate::store::test_support::{process_row, system_row, temp_writer};
    use crate::store::types::{ProcessRow, SystemMetric, WriteBatch};
    use crate::store::{DAY_MS, Writer};

    const NOW: i64 = 200 * DAY_MS;
    const MB: i64 = 1024 * 1024;

    fn seed_system_rollup(writer: &Writer, table: &str, first: i64, step: i64, count: i64) {
        let conn = writer.conn();
        conn.execute_batch("BEGIN")
            .unwrap_or_else(|e| panic!("{e}"));
        for i in 0..count {
            conn.execute(
                &format!(
                    "INSERT INTO {table}(bucket, cpu_pct_avg, cpu_pct_max, samples) VALUES (?1, ?2, ?3, 12)"
                ),
                params![first + i * step, (i % 100) as f64, (i % 100) as f64 + 50.0],
            )
            .unwrap_or_else(|e| panic!("{e}"));
        }
        conn.execute_batch("COMMIT")
            .unwrap_or_else(|e| panic!("{e}"));
    }

    fn cpu_request(from: i64, to: i64) -> SeriesRequest {
        SeriesRequest {
            target: SeriesTarget::System {
                metric: SystemMetric::CpuPct,
            },
            from_ms: from as f64,
            to_ms: to as f64,
        }
    }

    fn series(writer: &Writer, from: i64, to: i64) -> SeriesResponse {
        query_series(writer.conn(), &cpu_request(from, to), NOW).unwrap_or_else(|e| panic!("{e}"))
    }

    #[test]
    fn resolution_follows_range_and_data_age() {
        let pick = |from, to| pick_resolution(from, to, NOW);
        assert_eq!(pick(NOW - HOUR_MS, NOW), Resolution::Raw);
        assert_eq!(pick(NOW - 2 * HOUR_MS, NOW), Resolution::Raw);
        assert_eq!(pick(NOW - 3 * HOUR_MS, NOW), Resolution::Minute);
        assert_eq!(pick(NOW - 7 * DAY_MS, NOW), Resolution::Minute);
        assert_eq!(pick(NOW - 8 * DAY_MS, NOW), Resolution::Hour);
        assert_eq!(pick(NOW - 30 * DAY_MS, NOW), Resolution::Hour);
        // A short window in the past is beyond raw retention.
        assert_eq!(
            pick(NOW - 5 * DAY_MS, NOW - 5 * DAY_MS + HOUR_MS),
            Resolution::Minute
        );
        assert_eq!(
            pick(NOW - 40 * DAY_MS, NOW - 40 * DAY_MS + HOUR_MS),
            Resolution::Hour
        );
    }

    #[test]
    fn one_hour_returns_raw_points() {
        let mut db = temp_writer();
        for n in 0..720 {
            let batch = WriteBatch {
                ts: NOW - HOUR_MS + n * 5000,
                system: Some(system_row(n as f64 % 50.0)),
                processes: vec![],
            };
            db.writer
                .write_batch(&batch)
                .unwrap_or_else(|e| panic!("{e}"));
        }
        let response = series(&db.writer, NOW - HOUR_MS, NOW);
        assert_eq!(response.resolution, Resolution::Raw);
        assert_eq!(response.points.len(), 720);
        assert_eq!(response.bucket_ms, 0.0);
        assert!(response.points.iter().all(|p| p.avg == p.max));
        assert!(response.gaps.is_empty());
    }

    #[test]
    fn seven_days_use_minute_rollups_downsampled_with_avg_and_max() {
        let db = temp_writer();
        let first = NOW - 7 * DAY_MS;
        seed_system_rollup(
            &db.writer,
            "system_rollup_1m",
            first,
            MINUTE_MS,
            7 * 24 * 60,
        );
        let response = series(&db.writer, first, NOW);

        assert_eq!(response.resolution, Resolution::Minute);
        assert!(
            response.points.len() <= 2000,
            "{} points",
            response.points.len()
        );
        assert_eq!(response.bucket_ms, 6.0 * MINUTE_MS as f64);
        // First bucket merges minutes 0..=5 (values 0..=5, maxima 50..=55).
        let first_point = response.points[0];
        assert_eq!(first_point.avg, 2.5);
        assert_eq!(first_point.max, 55.0);
    }

    #[test]
    fn thirty_days_use_hour_rollups_without_downsampling() {
        let db = temp_writer();
        let first = NOW - 30 * DAY_MS;
        seed_system_rollup(&db.writer, "system_rollup_1h", first, HOUR_MS, 30 * 24);
        let response = series(&db.writer, first, NOW);
        assert_eq!(response.resolution, Resolution::Hour);
        assert_eq!(response.points.len(), 720);
        assert!(response.points.iter().all(|p| p.max >= p.avg));
    }

    #[test]
    fn a_year_is_downsampled_to_at_most_two_thousand_points() {
        let db = temp_writer();
        let first = NOW - 365 * DAY_MS;
        seed_system_rollup(&db.writer, "system_rollup_1h", first, HOUR_MS, 365 * 24);
        let response = series(&db.writer, first, NOW);
        assert!(response.points.len() <= 2000);
        assert_eq!(response.bucket_ms, 5.0 * HOUR_MS as f64);
    }

    #[test]
    fn dense_raw_data_beyond_the_limit_is_bucketed() {
        let mut db = temp_writer();
        // 1-second samples for 2 hours: 7200 rows, more than the cap.
        for n in 0..7200 {
            let batch = WriteBatch {
                ts: NOW - 2 * HOUR_MS + n * 1000,
                system: Some(system_row(10.0)),
                processes: vec![],
            };
            db.writer
                .write_batch(&batch)
                .unwrap_or_else(|e| panic!("{e}"));
        }
        let response = series(&db.writer, NOW - 2 * HOUR_MS, NOW);
        assert_eq!(response.resolution, Resolution::Raw);
        assert!(response.points.len() <= 2000);
        assert!(response.bucket_ms > 0.0);
    }

    #[test]
    fn metrics_without_data_return_no_points() {
        let mut db = temp_writer();
        let batch = WriteBatch {
            ts: NOW - 1000,
            system: Some(system_row(5.0)), // battery_pct is None
            processes: vec![],
        };
        db.writer
            .write_batch(&batch)
            .unwrap_or_else(|e| panic!("{e}"));
        let request = SeriesRequest {
            target: SeriesTarget::System {
                metric: SystemMetric::BatteryPct,
            },
            from_ms: (NOW - HOUR_MS) as f64,
            to_ms: NOW as f64,
        };
        let response =
            query_series(db.writer.conn(), &request, NOW).unwrap_or_else(|e| panic!("{e}"));
        assert!(response.points.is_empty());
    }

    #[test]
    fn an_empty_or_reversed_range_is_rejected() {
        let db = temp_writer();
        assert!(query_series(db.writer.conn(), &cpu_request(NOW, NOW), NOW).is_err());
        assert!(query_series(db.writer.conn(), &cpu_request(NOW, NOW - 1), NOW).is_err());
    }

    #[test]
    fn process_series_cover_raw_and_rolled_up_data() {
        let mut db = temp_writer();
        let start = NOW - 3 * HOUR_MS;
        for n in 0..720 {
            let batch = WriteBatch {
                ts: start + n * 5000,
                system: Some(system_row(1.0)),
                processes: vec![process_row(
                    "worker",
                    if n < 12 { 90.0 } else { 0.0 },
                    10 * MB,
                )],
            };
            db.writer
                .write_batch(&batch)
                .unwrap_or_else(|e| panic!("{e}"));
        }
        db.writer
            .maintain(NOW, &Default::default())
            .unwrap_or_else(|e| panic!("{e}"));
        let id: u32 = db
            .writer
            .conn()
            .query_row(
                "SELECT id FROM process_identity WHERE name = 'worker'",
                [],
                |r| r.get(0),
            )
            .unwrap_or_default();

        let request = |from, to, metric| SeriesRequest {
            target: SeriesTarget::Process {
                identity_id: id,
                metric,
            },
            from_ms: from as f64,
            to_ms: to as f64,
        };
        // Last 3h at minute resolution: first minute averages 90, max 90.
        let minute = query_series(
            db.writer.conn(),
            &request(start, NOW, ProcessMetric::Cpu),
            NOW,
        )
        .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(minute.resolution, Resolution::Minute);
        assert_eq!(minute.points[0].avg, 90.0);
        assert_eq!(minute.points[0].max, 90.0);
        assert_eq!(minute.points[1].avg, 0.0);

        // A one-hour window inside raw retention reads raw rows.
        let raw = query_series(
            db.writer.conn(),
            &request(NOW - HOUR_MS, NOW, ProcessMetric::Memory),
            NOW,
        )
        .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(raw.resolution, Resolution::Raw);
        assert!(raw.points.iter().all(|p| p.avg == (10 * MB) as f64));
    }

    #[test]
    fn gaps_pair_sleep_pause_and_downtime() {
        use PowerEventKind::*;
        let events = [
            (100, Start),
            (200, Sleep),
            (300, Wake),
            (400, Pause),
            (450, Start), // a restart while paused does not end the pause
            (500, Resume),
            (600, Stop),
            (700, Start),
            (800, Sleep), // never woke before the horizon
        ];
        let gaps = compute_gaps(&events, 900);
        let summary: Vec<(f64, f64, GapKind)> =
            gaps.iter().map(|g| (g.start, g.end, g.kind)).collect();
        assert_eq!(
            summary,
            vec![
                (200.0, 300.0, GapKind::Sleep),
                (400.0, 500.0, GapKind::Paused),
                (600.0, 700.0, GapKind::Stopped),
                (800.0, 900.0, GapKind::Sleep),
            ]
        );
    }

    #[test]
    fn series_report_gaps_clipped_to_the_range_including_ones_that_began_earlier() {
        let mut db = temp_writer();
        db.writer
            .write_events(&[
                (NOW - 3 * HOUR_MS, PowerEventKind::Sleep),
                (NOW - 30 * MINUTE_MS, PowerEventKind::Wake),
            ])
            .unwrap_or_else(|e| panic!("{e}"));
        let response = series(&db.writer, NOW - HOUR_MS, NOW);
        assert_eq!(
            response.gaps,
            vec![GapSegment {
                start: (NOW - HOUR_MS) as f64,
                end: (NOW - 30 * MINUTE_MS) as f64,
                kind: GapKind::Sleep
            }]
        );
    }

    // ---- top consumers ----

    fn app_row(group: &str, name: &str, cpu: f64, mem: i64) -> ProcessRow {
        ProcessRow {
            identity: IdentityKey {
                exe_path: format!("/Applications/{group}.app/Contents/MacOS/{name}"),
                name: name.to_string(),
                app_group: Some(group.to_string()),
            },
            cpu_pct: cpu,
            mem_bytes: mem,
            energy: None,
            threads: None,
        }
    }

    fn seed_ticks(
        writer: &mut Writer,
        first_ts: i64,
        ticks: i64,
        rows: &dyn Fn(i64) -> Vec<ProcessRow>,
    ) {
        for n in 0..ticks {
            let batch = WriteBatch {
                ts: first_ts + n * 5000,
                system: Some(system_row(1.0)),
                processes: rows(n),
            };
            writer.write_batch(&batch).unwrap_or_else(|e| panic!("{e}"));
        }
        writer
            .maintain(NOW, &Default::default())
            .unwrap_or_else(|e| panic!("{e}"));
    }

    fn top(
        writer: &Writer,
        metric: TopMetric,
        group_by: GroupBy,
        from: i64,
        to: i64,
        limit: u32,
    ) -> Vec<TopEntry> {
        let request = TopRequest {
            metric,
            group_by,
            from_ms: from as f64,
            to_ms: to as f64,
            limit,
        };
        top_consumers(writer.conn(), &request, NOW).unwrap_or_else(|e| panic!("{e}"))
    }

    #[test]
    fn processes_are_ranked_with_average_maximum_and_share() {
        let mut db = temp_writer();
        let first = NOW - 30 * HOUR_MS;
        seed_ticks(&mut db.writer, first, 720, &|n| {
            vec![
                app_row(
                    "Alpha",
                    "alpha-main",
                    10.0,
                    if n == 5 { 900 * MB } else { 400 * MB },
                ),
                app_row("Alpha", "alpha-helper", 5.0, 200 * MB),
                app_row("Beta", "beta", 1.0, 300 * MB),
                ProcessRow {
                    identity: IdentityKey::other(),
                    cpu_pct: 0.0,
                    mem_bytes: 100 * MB,
                    energy: None,
                    threads: None,
                },
            ]
        });
        let entries = top(
            &db.writer,
            TopMetric::Memory,
            GroupBy::Process,
            NOW - 36 * HOUR_MS,
            NOW - 24 * HOUR_MS,
            10,
        );

        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            vec!["alpha-main", "beta", "alpha-helper"],
            "other is never ranked"
        );
        assert_eq!(entries[0].max, Some((900 * MB) as f64));
        // 719 ticks at 400MB + one at 900MB.
        let expected_avg = (719.0 * 400.0 + 900.0) / 720.0 * MB as f64;
        assert!((entries[0].avg - expected_avg).abs() < 1.0);
        let total: f64 = (expected_avg / MB as f64 + 300.0 + 200.0 + 100.0) * MB as f64;
        assert!((entries[0].share - expected_avg / total).abs() < 1e-9);
        assert!(
            entries.iter().map(|e| e.share).sum::<f64>() < 1.0,
            "other holds the remainder"
        );
    }

    #[test]
    fn helpers_sum_into_their_application() {
        let mut db = temp_writer();
        seed_ticks(&mut db.writer, NOW - 30 * HOUR_MS, 720, &|_| {
            vec![
                app_row("Alpha", "alpha-main", 10.0, 400 * MB),
                app_row("Alpha", "alpha-helper", 5.0, 200 * MB),
                app_row("Beta", "beta", 1.0, 300 * MB),
            ]
        });
        let entries = top(
            &db.writer,
            TopMetric::Memory,
            GroupBy::AppGroup,
            NOW - 36 * HOUR_MS,
            NOW - 24 * HOUR_MS,
            10,
        );
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "Alpha");
        assert_eq!(entries[0].avg, (600 * MB) as f64);
        assert_eq!(entries[0].max, Some((600 * MB) as f64));
        assert!((entries[0].share - 600.0 / 900.0).abs() < 1e-9);
        assert_eq!(entries[1].name, "Beta");
    }

    #[test]
    fn top_ten_applications_for_yesterday_returns_ten_ranked_entries() {
        let mut db = temp_writer();
        seed_ticks(&mut db.writer, NOW - 30 * HOUR_MS, 120, &|_| {
            (1..=12)
                .map(|n| {
                    app_row(
                        &format!("App{n:02}"),
                        &format!("app{n:02}"),
                        1.0,
                        n * 50 * MB,
                    )
                })
                .collect()
        });
        let entries = top(
            &db.writer,
            TopMetric::Memory,
            GroupBy::AppGroup,
            NOW - 48 * HOUR_MS,
            NOW - 24 * HOUR_MS,
            10,
        );
        assert_eq!(entries.len(), 10);
        assert_eq!(entries[0].name, "App12");
        assert!(entries.windows(2).all(|w| w[0].avg >= w[1].avg));
        assert!(entries.iter().all(|e| e.share > 0.0 && e.max.is_some()));
    }

    #[test]
    fn short_recent_ranges_rank_from_raw_samples() {
        let mut db = temp_writer();
        seed_ticks(&mut db.writer, NOW - 20 * MINUTE_MS, 100, &|n| {
            vec![
                app_row("Alpha", "alpha", if n < 50 { 80.0 } else { 0.0 }, 10 * MB),
                app_row("Beta", "beta", 20.0, 10 * MB),
            ]
        });
        let entries = top(
            &db.writer,
            TopMetric::Cpu,
            GroupBy::Process,
            NOW - HOUR_MS,
            NOW,
            5,
        );
        // beta: 20 on every tick; alpha: 80 on half of them (average 40).
        assert_eq!(entries[0].name, "alpha");
        assert_eq!(entries[0].avg, 40.0);
        assert_eq!(entries[1].avg, 20.0);
    }

    #[test]
    fn energy_is_ranked_by_total_and_has_no_maximum() {
        let mut db = temp_writer();
        seed_ticks(&mut db.writer, NOW - 30 * HOUR_MS, 120, &|_| {
            let mut hungry = app_row("Alpha", "alpha", 1.0, 10 * MB);
            hungry.energy = Some(30.0);
            let mut sipping = app_row("Beta", "beta", 1.0, 10 * MB);
            sipping.energy = Some(10.0);
            vec![sipping, hungry]
        });
        let entries = top(
            &db.writer,
            TopMetric::Energy,
            GroupBy::Process,
            NOW - 36 * HOUR_MS,
            NOW - 24 * HOUR_MS,
            10,
        );
        assert_eq!(entries[0].name, "alpha");
        assert_eq!(entries[0].max, None);
        assert!((entries[0].share - 0.75).abs() < 1e-9);
    }

    #[test]
    fn an_empty_range_has_no_consumers() {
        let db = temp_writer();
        assert!(
            top(
                &db.writer,
                TopMetric::Cpu,
                GroupBy::Process,
                NOW - HOUR_MS,
                NOW,
                5
            )
            .is_empty()
        );
    }

    #[test]
    fn app_and_total_series_sum_processes_per_tick() {
        let mut db = temp_writer();
        let start = NOW - 3 * HOUR_MS;
        let member = |name: &str, cpu: f64, energy: f64| {
            let mut row = process_row(name, cpu, 10 * MB);
            row.identity.app_group = Some("Browser".into());
            row.energy = Some(energy);
            row
        };
        for n in 0..2160 {
            let batch = WriteBatch {
                ts: start + n * 5000,
                system: Some(system_row(1.0)),
                processes: vec![
                    member("browser", 30.0, 2.0),
                    member("browser-helper", 20.0, 3.0),
                    process_row("worker", 5.0, MB),
                ],
            };
            db.writer
                .write_batch(&batch)
                .unwrap_or_else(|e| panic!("{e}"));
        }
        db.writer
            .maintain(NOW, &Default::default())
            .unwrap_or_else(|e| panic!("{e}"));
        let run = |target: SeriesTarget, from: i64| {
            let request = SeriesRequest {
                target,
                from_ms: from as f64,
                to_ms: NOW as f64,
            };
            query_series(db.writer.conn(), &request, NOW).unwrap_or_else(|e| panic!("{e}"))
        };
        let browser_cpu = SeriesTarget::App {
            app_group: "Browser".into(),
            metric: ProcessMetric::Cpu,
        };
        let total_energy = SeriesTarget::AllProcesses {
            metric: ProcessMetric::Energy,
        };

        let raw = run(browser_cpu.clone(), NOW - HOUR_MS);
        assert_eq!(raw.resolution, Resolution::Raw);
        assert!(!raw.points.is_empty());
        assert!(raw.points.iter().all(|p| p.avg == 50.0 && p.max == 50.0));

        let minute = run(browser_cpu, start);
        assert_eq!(minute.resolution, Resolution::Minute);
        assert!(!minute.points.is_empty());
        assert!(
            minute
                .points
                .iter()
                .all(|p| (p.avg - 50.0).abs() < 1e-9 && p.max == 50.0)
        );

        for from in [NOW - HOUR_MS, start] {
            let energy = run(total_energy.clone(), from);
            assert!(!energy.points.is_empty());
            assert!(energy.points.iter().all(|p| (p.avg - 5.0).abs() < 1e-9));
        }
    }

    #[test]
    fn disk_usage_reports_the_previous_snapshot_for_deltas() {
        use crate::store::types::DiskEntry;
        let mut db = temp_writer();
        let entry = |path: &str, bytes: Option<u64>| DiskEntry {
            path: path.into(),
            bytes,
        };
        db.writer
            .write_disk_usage(1_000, &[entry("/h/a", Some(100)), entry("/h/b", None)])
            .unwrap_or_else(|e| panic!("{e}"));
        db.writer
            .write_disk_usage(
                2_000,
                &[
                    entry("/h/a", Some(250)),
                    entry("/h/b", Some(7)),
                    entry("/h/new", Some(1)),
                ],
            )
            .unwrap_or_else(|e| panic!("{e}"));
        let snapshot = latest_disk_usage(db.writer.conn()).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(snapshot.previous_ts, Some(1_000.0));
        let previous = |path: &str| {
            snapshot
                .entries
                .iter()
                .find(|e| e.path == path)
                .and_then(|e| e.previous_bytes)
        };
        assert_eq!(previous("/h/a"), Some(100.0));
        assert_eq!(previous("/h/b"), None);
        assert_eq!(previous("/h/new"), None);
    }

    #[test]
    fn live_snapshot_is_the_newest_sample() {
        let mut db = temp_writer();
        assert_eq!(live_snapshot(db.writer.conn()).unwrap_or_default(), None);
        for (ts, cpu) in [(NOW - 5000, 10.0), (NOW, 42.0)] {
            let batch = WriteBatch {
                ts,
                system: Some(system_row(cpu)),
                processes: vec![],
            };
            db.writer
                .write_batch(&batch)
                .unwrap_or_else(|e| panic!("{e}"));
        }
        let live = live_snapshot(db.writer.conn())
            .unwrap_or_default()
            .unwrap_or_else(|| panic!("no snapshot"));
        assert_eq!(live.ts, NOW as f64);
        assert_eq!(live.cpu_pct, Some(42.0));
        assert_eq!(live.mem_pressure, Some(0));
        assert_eq!(live.battery_pct, None);
    }
}
