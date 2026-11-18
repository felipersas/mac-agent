//! Seeded-data benchmark for task 6.1: a month of history must stay queryable in
//! under 200 ms and the file under 500 MB. Slow to seed, so ignored by default:
//!
//! `cargo test --release -- --ignored seeded_thirty_day_history --nocapture`

use std::time::Instant;

use super::test_support::temp_writer;
use super::types::{
    GroupBy, ProcessMetric, SeriesRequest, SeriesTarget, SystemMetric, TopMetric, TopRequest,
};
use super::{DAY_MS, HOUR_MS, MINUTE_MS, db_size_bytes, query};

const NOW: i64 = 300 * DAY_MS;
/// Identities seen in a typical hour / minute on a busy machine.
const IDENTITIES: i64 = 120;
const ACTIVE_PER_MINUTE: i64 = 30;
const TICKS_48H: i64 = 48 * 3600 / 5;

fn elapsed_ms(started: Instant) -> f64 {
    started.elapsed().as_secs_f64() * 1000.0
}

#[test]
#[ignore = "benchmark: seeds ~2M rows"]
fn seeded_thirty_day_history() {
    let db = temp_writer();
    let conn = db.writer.conn();
    let seeding = Instant::now();

    conn.execute_batch(&format!(
        "BEGIN;
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {IDENTITIES})
         INSERT INTO process_identity(id, exe_path, name, bundle_id, app_group)
         SELECT i, '/Applications/App' || (i / 4) || '.app/Contents/MacOS/process-' || i,
                'process-' || i, 'com.example.app' || (i / 4), 'App' || (i / 4) FROM n;

         -- 30 days of minute rollups (ending 48h ago, raw covers the rest)
         WITH RECURSIVE m(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM m WHERE i < {minutes})
         INSERT INTO system_rollup_1m(bucket, cpu_pct_avg, cpu_pct_max, mem_used_avg, mem_used_max,
             mem_pressure_avg, mem_pressure_max, swap_used_avg, swap_used_max, load1_avg, load1_max,
             disk_free_avg, disk_free_max, battery_pct_avg, battery_pct_max, on_ac_avg, on_ac_max,
             thermal_state_avg, thermal_state_max, samples)
         SELECT {minute_start} + i * {MINUTE_MS}, i % 60, i % 60 + 30, 8e9, 9e9, 0, 1, 1e9, 2e9, 1.5, 3.0,
                1e11, 1e11, 80, 80, 1, 1, 0, 1, 12 FROM m;

         WITH RECURSIVE m(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM m WHERE i < {minutes}),
              p(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM p WHERE j < {ACTIVE_PER_MINUTE})
         INSERT INTO process_rollup_1m(bucket, identity_id, cpu_avg, cpu_max, mem_avg, mem_max, energy_sum, samples)
         SELECT {minute_start} + i * {MINUTE_MS}, ((i + j * 7) % {IDENTITIES}) + 1, (i + j) % 40, (i + j) % 40 + 20,
                2e8 + j * 1e6, 3e8 + j * 1e6, j, 12 FROM m, p;

         WITH RECURSIVE h(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM h WHERE i < {hours})
         INSERT INTO system_rollup_1h(bucket, cpu_pct_avg, cpu_pct_max, mem_used_avg, mem_used_max, samples)
         SELECT {hour_start} + i * {HOUR_MS}, i % 60, i % 60 + 30, 8e9, 9e9, 720 FROM h;

         WITH RECURSIVE h(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM h WHERE i < {hours}),
              p(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM p WHERE j < {IDENTITIES})
         INSERT INTO process_rollup_1h(bucket, identity_id, cpu_avg, cpu_max, mem_avg, mem_max, energy_sum, samples)
         SELECT {hour_start} + i * {HOUR_MS}, j, (i + j) % 30, (i + j) % 30 + 40, 2e8, 3e8, j, 720 FROM h, p;

         -- 48h of raw samples
         WITH RECURSIVE t(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM t WHERE i < {TICKS_48H})
         INSERT INTO system_sample(ts, cpu_pct, mem_used, mem_pressure, swap_used, load1, disk_free,
             battery_pct, on_ac, thermal_state)
         SELECT {raw_start} + i * 5000, i % 100, 8e9, 0, 1e9, 1.5, 1e11, 80, 1, 0 FROM t;

         WITH RECURSIVE t(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM t WHERE i < {TICKS_48H}),
              p(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM p WHERE j < {ACTIVE_PER_MINUTE})
         INSERT INTO process_sample(ts, identity_id, cpu_pct, mem_bytes, energy, threads)
         SELECT {raw_start} + i * 5000, ((i + j * 7) % {IDENTITIES}) + 1, (i + j) % 40, 2e8 + j * 1e6,
                CASE WHEN i % 12 = 0 THEN j ELSE NULL END, NULL FROM t, p;
         COMMIT;",
        minutes = 30 * 24 * 60 - 1,
        minute_start = NOW - 48 * HOUR_MS - 30 * DAY_MS,
        hours = 30 * 24 - 1,
        hour_start = NOW - 30 * DAY_MS,
        raw_start = NOW - 48 * HOUR_MS,
    ))
    .unwrap_or_else(|e| panic!("seeding failed: {e}"));
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
        .unwrap_or_else(|e| panic!("{e}"));
    let seeded_rows: i64 = [
        "process_rollup_1m",
        "process_rollup_1h",
        "process_sample",
        "system_sample",
    ]
    .iter()
    .map(|t| {
        conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap_or(0)
    })
    .sum();
    let size_mb = db_size_bytes(&db.path()) as f64 / 1_048_576.0;
    println!(
        "seeded {seeded_rows} rows in {:.1}s; file {size_mb:.0} MB",
        seeding.elapsed().as_secs_f64()
    );

    let mut slowest_30d: f64 = 0.0;
    let mut report = |label: &str, ms: f64, thirty_day: bool| {
        println!("{label:<44} {ms:>8.1} ms");
        if thirty_day {
            slowest_30d = slowest_30d.max(ms);
        }
    };

    // Warm the page cache once so we time the queries, not the first disk read.
    let series = |from: i64, target| {
        let request = SeriesRequest {
            target,
            from_ms: from as f64,
            to_ms: NOW as f64,
        };
        query::query_series(conn, &request, NOW).unwrap_or_else(|e| panic!("{e}"))
    };
    let top = |from: i64, metric, group_by| {
        let request = TopRequest {
            metric,
            group_by,
            from_ms: from as f64,
            to_ms: NOW as f64,
            limit: 10,
        };
        query::top_consumers(conn, &request, NOW).unwrap_or_else(|e| panic!("{e}"))
    };
    let system_cpu = SeriesTarget::System {
        metric: SystemMetric::CpuPct,
    };
    let process_cpu = SeriesTarget::Process {
        identity_id: 5,
        metric: ProcessMetric::Cpu,
    };

    for (label, thirty_day, run) in [
        (
            "30d system CPU series",
            true,
            Box::new(|| drop(series(NOW - 30 * DAY_MS, system_cpu.clone()))) as Box<dyn Fn()>,
        ),
        (
            "30d process CPU series",
            true,
            Box::new(|| drop(series(NOW - 30 * DAY_MS, process_cpu.clone()))),
        ),
        (
            "30d top 10 by process (memory)",
            true,
            Box::new(|| drop(top(NOW - 30 * DAY_MS, TopMetric::Memory, GroupBy::Process))),
        ),
        (
            "30d top 10 by app group (memory)",
            true,
            Box::new(|| drop(top(NOW - 30 * DAY_MS, TopMetric::Memory, GroupBy::AppGroup))),
        ),
        (
            "7d system CPU series (1-minute)",
            false,
            Box::new(|| drop(series(NOW - 7 * DAY_MS, system_cpu.clone()))),
        ),
        (
            "7d top 10 by app group (1-minute)",
            false,
            Box::new(|| drop(top(NOW - 7 * DAY_MS, TopMetric::Cpu, GroupBy::AppGroup))),
        ),
        (
            "1h system CPU series (raw)",
            false,
            Box::new(|| drop(series(NOW - HOUR_MS, system_cpu.clone()))),
        ),
    ] {
        run(); // warm-up
        let started = Instant::now();
        run();
        report(label, elapsed_ms(started), thirty_day);
    }

    assert!(
        slowest_30d < 200.0,
        "30-day queries took {slowest_30d:.1} ms (budget 200 ms)"
    );
    assert!(
        size_mb < 500.0,
        "database is {size_mb:.0} MB (budget 500 MB)"
    );
}
