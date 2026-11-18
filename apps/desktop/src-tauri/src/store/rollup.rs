//! Rollups and retention. Every step is idempotent and driven by watermarks
//! stored in `meta`, so the job can run at any time and catch up after downtime.

use rusqlite::{Connection, OptionalExtension, params};

use super::types::{SYSTEM_METRICS, SystemMetric};
use super::{DAY_MS, HOUR_MS, MINUTE_MS, StoreResult};

pub const WATERMARK_1M: &str = "rollup_1m_watermark";
pub const WATERMARK_1H: &str = "rollup_1h_watermark";

/// Catch-up is processed in slices so one transaction never gets huge.
const CATCH_UP_SLICE_MS: i64 = 6 * HOUR_MS;
const VACUUM_PAGES: i64 = 2000;

#[derive(Debug, Clone, Copy)]
pub struct Retention {
    pub raw_ms: i64,
    pub minute_ms: i64,
    pub hour_ms: i64,
    pub event_ms: i64,
    pub login_snapshot_ms: i64,
    pub disk_snapshot_ms: i64,
    pub delete_batch: i64,
}

impl Default for Retention {
    fn default() -> Self {
        Self {
            raw_ms: 2 * DAY_MS,
            minute_ms: 30 * DAY_MS,
            hour_ms: 365 * DAY_MS,
            event_ms: 365 * DAY_MS,
            login_snapshot_ms: 30 * DAY_MS,
            disk_snapshot_ms: 365 * DAY_MS,
            delete_batch: 10_000,
        }
    }
}

pub fn maintain(conn: &mut Connection, now_ms: i64, retention: &Retention) -> StoreResult<()> {
    rollup_minutes(conn, now_ms)?;
    rollup_hours(conn, now_ms)?;
    let deleted = expire(conn, now_ms, retention)?;
    if deleted > 0 {
        conn.execute_batch(&format!("PRAGMA incremental_vacuum({VACUUM_PAGES});"))?;
    }
    // Truncate the WAL so long-lived readers cannot make it grow unbounded. A
    // busy reader only delays this; it is not an error.
    if let Err(error) = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())) {
        tracing::debug!(%error, "wal checkpoint skipped");
    }
    Ok(())
}

fn floor(ts: i64, width: i64) -> i64 {
    ts.div_euclid(width) * width
}

pub fn watermark(conn: &Connection, key: &str) -> StoreResult<Option<i64>> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| {
            row.get::<_, String>(0)
        })
        .optional()?
        .and_then(|value| value.parse().ok()))
}

fn set_watermark(conn: &Connection, key: &str, value: i64) -> StoreResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO meta(key, value) VALUES (?1, ?2)",
        params![key, value.to_string()],
    )?;
    Ok(())
}

fn min_ts(conn: &Connection, sql: &str) -> StoreResult<Option<i64>> {
    Ok(conn.query_row(sql, [], |row| row.get(0))?)
}

fn rollup_minutes(conn: &mut Connection, now_ms: i64) -> StoreResult<()> {
    let end = floor(now_ms, MINUTE_MS);
    let start = match watermark(conn, WATERMARK_1M)? {
        Some(mark) => mark,
        None => {
            let system = min_ts(conn, "SELECT MIN(ts) FROM system_sample")?;
            let process = min_ts(conn, "SELECT MIN(ts) FROM process_sample")?;
            match system.into_iter().chain(process).min() {
                Some(first) => floor(first, MINUTE_MS),
                None => return Ok(()),
            }
        }
    };
    let system_sql = system_minute_sql();
    let mut from = start;
    while from < end {
        let to = (from + CATCH_UP_SLICE_MS).min(end);
        let tx = conn.transaction()?;
        tx.execute(&system_sql, params![from, to])?;
        tx.execute(PROCESS_MINUTE_SQL, params![from, to])?;
        set_watermark(&tx, WATERMARK_1M, to)?;
        tx.commit()?;
        from = to;
    }
    Ok(())
}

fn rollup_hours(conn: &mut Connection, now_ms: i64) -> StoreResult<()> {
    let Some(minute_mark) = watermark(conn, WATERMARK_1M)? else {
        return Ok(());
    };
    // An hour is complete only once all its minutes are rolled up.
    let end = floor(now_ms, HOUR_MS).min(floor(minute_mark, HOUR_MS));
    let start = match watermark(conn, WATERMARK_1H)? {
        Some(mark) => mark,
        None => match min_ts(conn, "SELECT MIN(bucket) FROM system_rollup_1m")? {
            Some(first) => floor(first, HOUR_MS),
            None => return Ok(()),
        },
    };
    let system_sql = system_hour_sql();
    let mut from = start;
    while from < end {
        let to = (from + CATCH_UP_SLICE_MS).min(end);
        let tx = conn.transaction()?;
        tx.execute(&system_sql, params![from, to])?;
        tx.execute(PROCESS_HOUR_SQL, params![from, to])?;
        set_watermark(&tx, WATERMARK_1H, to)?;
        tx.commit()?;
        from = to;
    }
    Ok(())
}

fn rollup_columns() -> String {
    SYSTEM_METRICS
        .iter()
        .map(|m: &SystemMetric| format!("{c}_avg, {c}_max", c = m.column()))
        .collect::<Vec<_>>()
        .join(", ")
}

fn system_minute_sql() -> String {
    let aggregates = SYSTEM_METRICS
        .iter()
        .map(|m| format!("AVG({c}), MAX({c})", c = m.column()))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "INSERT OR REPLACE INTO system_rollup_1m(bucket, {cols}, samples) \
         SELECT ts / {MINUTE_MS} * {MINUTE_MS} AS b, {aggregates}, COUNT(*) \
         FROM system_sample WHERE ts >= ?1 AND ts < ?2 GROUP BY b",
        cols = rollup_columns()
    )
}

fn system_hour_sql() -> String {
    let aggregates = SYSTEM_METRICS
        .iter()
        .map(|m| {
            let c = m.column();
            format!(
                "SUM({c}_avg * samples) * 1.0 / NULLIF(SUM(CASE WHEN {c}_avg IS NOT NULL THEN samples END), 0), \
                 MAX({c}_max)"
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "INSERT OR REPLACE INTO system_rollup_1h(bucket, {cols}, samples) \
         SELECT bucket / {HOUR_MS} * {HOUR_MS} AS b, {aggregates}, SUM(samples) \
         FROM system_rollup_1m WHERE bucket >= ?1 AND bucket < ?2 GROUP BY b",
        cols = rollup_columns()
    )
}

// Averages divide by every tick in the bucket, so ticks where a process was
// below the significance threshold count as zero instead of being skipped.
const PROCESS_MINUTE_SQL: &str = "\
INSERT OR REPLACE INTO process_rollup_1m(bucket, identity_id, cpu_avg, cpu_max, mem_avg, mem_max, energy_sum, samples) \
SELECT t.b, p.identity_id, SUM(p.cpu_pct) * 1.0 / t.n, MAX(p.cpu_pct), \
       SUM(p.mem_bytes) * 1.0 / t.n, MAX(p.mem_bytes), SUM(COALESCE(p.energy, 0)), t.n \
FROM process_sample p \
JOIN (SELECT ts / 60000 * 60000 AS b, COUNT(DISTINCT ts) AS n FROM process_sample \
      WHERE ts >= ?1 AND ts < ?2 GROUP BY b) t ON t.b = p.ts / 60000 * 60000 \
WHERE p.ts >= ?1 AND p.ts < ?2 \
GROUP BY t.b, p.identity_id";

const PROCESS_HOUR_SQL: &str = "\
INSERT OR REPLACE INTO process_rollup_1h(bucket, identity_id, cpu_avg, cpu_max, mem_avg, mem_max, energy_sum, samples) \
SELECT t.hb, r.identity_id, SUM(r.cpu_avg * r.samples) * 1.0 / t.n, MAX(r.cpu_max), \
       SUM(r.mem_avg * r.samples) * 1.0 / t.n, MAX(r.mem_max), SUM(r.energy_sum), t.n \
FROM process_rollup_1m r \
JOIN (SELECT bucket / 3600000 * 3600000 AS hb, SUM(bs) AS n \
      FROM (SELECT bucket, MAX(samples) AS bs FROM process_rollup_1m \
            WHERE bucket >= ?1 AND bucket < ?2 GROUP BY bucket) GROUP BY hb) t \
     ON t.hb = r.bucket / 3600000 * 3600000 \
WHERE r.bucket >= ?1 AND r.bucket < ?2 \
GROUP BY t.hb, r.identity_id";

/// Deletes expired rows, never past a watermark. Returns the rows removed.
fn expire(conn: &Connection, now_ms: i64, retention: &Retention) -> StoreResult<usize> {
    let mut deleted = 0;
    let minute_mark = watermark(conn, WATERMARK_1M)?;
    let hour_mark = watermark(conn, WATERMARK_1H)?;
    let batch = retention.delete_batch;

    // Without a watermark nothing has been summarized yet, so nothing may go.
    if let Some(mark) = minute_mark {
        let cutoff = (now_ms - retention.raw_ms).min(mark);
        deleted += delete_batched(conn, "system_sample", "ts", "ts", cutoff, batch)?;
        deleted += delete_batched(
            conn,
            "process_sample",
            "ts, identity_id",
            "ts",
            cutoff,
            batch,
        )?;
    }
    if let Some(mark) = hour_mark {
        let cutoff = (now_ms - retention.minute_ms).min(mark);
        deleted += delete_batched(conn, "system_rollup_1m", "bucket", "bucket", cutoff, batch)?;
        deleted += delete_batched(
            conn,
            "process_rollup_1m",
            "bucket, identity_id",
            "bucket",
            cutoff,
            batch,
        )?;
    }
    let hour_cutoff = now_ms - retention.hour_ms;
    deleted += delete_batched(
        conn,
        "system_rollup_1h",
        "bucket",
        "bucket",
        hour_cutoff,
        batch,
    )?;
    deleted += delete_batched(
        conn,
        "process_rollup_1h",
        "bucket, identity_id",
        "bucket",
        hour_cutoff,
        batch,
    )?;
    deleted += delete_batched(
        conn,
        "power_event",
        "rowid",
        "ts",
        now_ms - retention.event_ms,
        batch,
    )?;
    deleted += delete_batched(
        conn,
        "disk_usage_snapshot",
        "rowid",
        "ts",
        now_ms - retention.disk_snapshot_ms,
        batch,
    )?;
    // The latest login-item snapshot is always kept: it carries `first_seen`.
    let latest_login: Option<i64> =
        conn.query_row("SELECT MAX(ts) FROM login_item_snapshot", [], |r| r.get(0))?;
    if let Some(latest) = latest_login {
        let cutoff = (now_ms - retention.login_snapshot_ms).min(latest);
        deleted += delete_batched(conn, "login_item_snapshot", "rowid", "ts", cutoff, batch)?;
    }
    Ok(deleted)
}

/// Deletes rows with `column < cutoff` in bounded batches so the single writer
/// is never held for long.
fn delete_batched(
    conn: &Connection,
    table: &str,
    keys: &str,
    column: &str,
    cutoff: i64,
    batch: i64,
) -> StoreResult<usize> {
    let sql = format!(
        "DELETE FROM {table} WHERE ({keys}) IN \
         (SELECT {keys} FROM {table} WHERE {column} < ?1 LIMIT ?2)"
    );
    let mut total = 0;
    loop {
        let changed = conn.execute(&sql, params![cutoff, batch])?;
        total += changed;
        if changed == 0 {
            return Ok(total);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::test_support::{count, process_row, system_row, temp_writer};
    use crate::store::types::WriteBatch;

    const T0: i64 = 100 * DAY_MS;

    fn tick(writer: &mut crate::store::Writer, ts: i64, spike_cpu: f64) {
        let batch = WriteBatch {
            ts,
            system: Some(system_row(spike_cpu.min(100.0))),
            processes: vec![
                process_row("spiky", spike_cpu, 50_000_000),
                process_row("calm", 0.5, 10),
            ],
        };
        writer.write_batch(&batch).unwrap_or_else(|e| panic!("{e}"));
    }

    fn fill_hour(
        writer: &mut crate::store::Writer,
        hour_start: i64,
        spike_ticks: std::ops::Range<i64>,
    ) {
        for n in 0..720 {
            let cpu = if spike_ticks.contains(&n) { 300.0 } else { 0.0 };
            tick(writer, hour_start + n * 5000, cpu);
        }
    }

    fn maintain_at(writer: &mut crate::store::Writer, now: i64) {
        writer
            .maintain(now, &Retention::default())
            .unwrap_or_else(|e| panic!("{e}"));
    }

    #[test]
    fn short_spike_survives_the_hourly_rollup() {
        let mut db = temp_writer();
        fill_hour(&mut db.writer, T0, 100..102); // 10 seconds at 300%
        maintain_at(&mut db.writer, T0 + 2 * HOUR_MS);

        let (avg, max, samples): (f64, f64, i64) = db
            .writer
            .conn()
            .query_row(
                "SELECT r.cpu_avg, r.cpu_max, r.samples FROM process_rollup_1h r \
                 JOIN process_identity i ON i.id = r.identity_id WHERE i.name = 'spiky'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(max, 300.0);
        assert_eq!(samples, 720);
        assert!(avg > 0.5 && avg < 5.0, "average should stay low, got {avg}");
        assert_eq!(count(&db.writer, "system_rollup_1h"), 1);
    }

    #[test]
    fn rollups_are_idempotent() {
        let mut db = temp_writer();
        fill_hour(&mut db.writer, T0, 0..0);
        maintain_at(&mut db.writer, T0 + 2 * HOUR_MS);
        let before = (
            count(&db.writer, "process_rollup_1m"),
            count(&db.writer, "process_rollup_1h"),
        );
        maintain_at(&mut db.writer, T0 + 2 * HOUR_MS);
        assert_eq!(
            before,
            (
                count(&db.writer, "process_rollup_1m"),
                count(&db.writer, "process_rollup_1h")
            )
        );
        assert_eq!(before.0, 120); // 60 minutes x 2 identities
    }

    #[test]
    fn old_raw_samples_expire_and_rollups_remain() {
        let mut db = temp_writer();
        fill_hour(&mut db.writer, T0, 0..0);
        let now = T0 + 3 * DAY_MS;
        tick(&mut db.writer, now + 1000, 1.0); // recent, still unsummarized: must survive
        maintain_at(&mut db.writer, now);

        assert_eq!(count(&db.writer, "system_sample"), 1);
        assert_eq!(count(&db.writer, "process_sample"), 2);
        assert_eq!(count(&db.writer, "system_rollup_1m"), 60);
        assert_eq!(count(&db.writer, "system_rollup_1h"), 1);
    }

    #[test]
    fn nothing_is_expired_before_it_is_rolled_up() {
        let mut db = temp_writer();
        fill_hour(&mut db.writer, T0, 0..0);
        // No watermark yet: even ancient raw rows must stay.
        let deleted = expire(db.writer.conn(), T0 + 30 * DAY_MS, &Retention::default())
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(deleted, 0);
        assert_eq!(count(&db.writer, "system_sample"), 720);
    }

    #[test]
    fn app_closed_for_a_week_rolls_up_before_expiring() {
        let mut db = temp_writer();
        for hour in 0..3 {
            fill_hour(&mut db.writer, T0 + hour * HOUR_MS, 0..0);
        }
        // First maintenance run happens a week later: raw data is long expired by age.
        maintain_at(&mut db.writer, T0 + 7 * DAY_MS);

        assert_eq!(count(&db.writer, "system_sample"), 0);
        assert_eq!(count(&db.writer, "system_rollup_1m"), 180);
        assert_eq!(count(&db.writer, "system_rollup_1h"), 3);
        assert_eq!(count(&db.writer, "process_rollup_1h"), 6);
    }

    #[test]
    fn minute_rollups_expire_after_thirty_days_but_hour_rollups_stay() {
        let mut db = temp_writer();
        fill_hour(&mut db.writer, T0, 0..0);
        maintain_at(&mut db.writer, T0 + 2 * HOUR_MS);
        maintain_at(&mut db.writer, T0 + 31 * DAY_MS);
        assert_eq!(count(&db.writer, "system_rollup_1m"), 0);
        assert_eq!(count(&db.writer, "process_rollup_1m"), 0);
        assert_eq!(count(&db.writer, "system_rollup_1h"), 1);
        maintain_at(&mut db.writer, T0 + 366 * DAY_MS);
        assert_eq!(count(&db.writer, "system_rollup_1h"), 0);
    }

    #[test]
    fn retention_deletes_in_batches() {
        let mut db = temp_writer();
        fill_hour(&mut db.writer, T0, 0..0);
        let retention = Retention {
            delete_batch: 7,
            ..Retention::default()
        };
        db.writer
            .maintain(T0 + 5 * DAY_MS, &retention)
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(count(&db.writer, "process_sample"), 0);
    }
}
