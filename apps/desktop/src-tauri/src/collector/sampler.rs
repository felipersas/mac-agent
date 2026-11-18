//! One sampling tick: read the fast sources, pick the significant processes,
//! detect gaps and hand a single batch to the writer.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use super::failure_log::FailureLog;
use super::schedule::{Due, Schedule};
use super::sources::*;
use crate::store::WriterHandle;
use crate::store::identity::{IdentityKey, app_group_from_path};
use crate::store::types::{PowerEventKind, ProcessRow, SystemRow, WriteBatch};
use crate::store::writer::{META_PAUSED, StartupState};

#[derive(Debug, Clone, Copy)]
pub struct CollectorConfig {
    pub interval_ms: i64,
    /// Keep the top N processes by CPU and by memory even below the thresholds.
    pub top_n: usize,
    pub cpu_threshold_pct: f64,
    pub mem_threshold_bytes: u64,
    /// A silence longer than this many intervals is a gap.
    pub gap_intervals: i64,
}

impl Default for CollectorConfig {
    fn default() -> Self {
        Self {
            interval_ms: 5_000,
            top_n: 15,
            cpu_threshold_pct: 1.0,
            mem_threshold_bytes: 100 * 1024 * 1024,
            gap_intervals: 3,
        }
    }
}

/// Latest values of the signals sampled less often than the main tick.
#[derive(Debug, Default, Clone)]
pub struct SlowReadings {
    pub power: Option<PowerReading>,
    pub energy: HashMap<u32, f64>,
}

pub type SharedSlow = Arc<Mutex<SlowReadings>>;

/// Refreshes `SlowReadings`; runs on its own cadence so that a slow shell-out
/// never delays the main tick.
pub struct SlowSampler {
    power: Box<dyn PowerSource>,
    energy: Box<dyn EnergySource>,
    latest: SharedSlow,
    failures: FailureLog,
    clock: Arc<dyn Clock>,
}

impl SlowSampler {
    pub fn new(
        power: Box<dyn PowerSource>,
        energy: Box<dyn EnergySource>,
        clock: Arc<dyn Clock>,
    ) -> (Self, SharedSlow) {
        let latest = SharedSlow::default();
        let sampler = Self {
            power,
            energy,
            latest: Arc::clone(&latest),
            failures: FailureLog::default(),
            clock,
        };
        (sampler, latest)
    }

    pub fn refresh(&mut self) {
        let now = self.clock.now_ms();
        // Failed signals are cleared rather than left stale.
        let power = match self.power.read() {
            Ok(reading) => {
                self.failures.success("power");
                Some(reading)
            }
            Err(error) => {
                self.failures.failure("power", &error, now);
                None
            }
        };
        let energy = match self.energy.read() {
            Ok(reading) => {
                self.failures.success("energy");
                reading
            }
            Err(error) => {
                self.failures.failure("energy", &error, now);
                HashMap::new()
            }
        };
        let mut latest = self.latest.lock().unwrap_or_else(PoisonError::into_inner);
        latest.power = power;
        latest.energy = energy;
    }

    pub fn failures(&self) -> &FailureLog {
        &self.failures
    }
}

pub struct Collector {
    config: CollectorConfig,
    clock: Arc<dyn Clock>,
    system: Box<dyn SystemSource>,
    processes: Box<dyn ProcessSource>,
    slow: SharedSlow,
    writer: WriterHandle,
    failures: FailureLog,
    schedule: Schedule,
    paused: Arc<AtomicBool>,
    last_ts: Option<i64>,
    last_event_ts: Option<i64>,
}

impl Collector {
    pub fn new(
        config: CollectorConfig,
        clock: Arc<dyn Clock>,
        system: Box<dyn SystemSource>,
        processes: Box<dyn ProcessSource>,
        slow: SharedSlow,
        writer: WriterHandle,
    ) -> Self {
        Self {
            config,
            clock,
            system,
            processes,
            slow,
            writer,
            failures: FailureLog::default(),
            schedule: Schedule::default(),
            paused: Arc::new(AtomicBool::new(false)),
            last_ts: None,
            last_event_ts: None,
        }
    }

    pub fn paused_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.paused)
    }

    pub fn failures(&self) -> &FailureLog {
        &self.failures
    }

    pub fn interval_ms(&self) -> i64 {
        self.config.interval_ms
    }

    /// Restores state from the previous run and records `start`. If the last
    /// run left samples but no event after them it ended without a `stop`
    /// (crash, power loss): the silence is closed with a synthetic one.
    pub fn start(&mut self, previous: StartupState) {
        let now = self.clock.now_ms();
        self.last_ts = previous.last_sample_ts;
        self.last_event_ts = previous.last_event_ts;
        self.schedule = Schedule::new(previous.last_disk_snapshot_ts);
        self.paused.store(previous.paused, Ordering::SeqCst);

        let mut events = Vec::new();
        if let Some(last) = previous.last_sample_ts
            && !previous.paused
            && previous.last_event_ts.is_none_or(|event| event < last)
        {
            events.push((
                (last + self.config.interval_ms).min(now),
                PowerEventKind::Stop,
            ));
        }
        events.push((now, PowerEventKind::Start));
        self.last_event_ts = Some(now);
        self.writer.submit_events(events);
    }

    pub fn shutdown(&mut self) {
        let now = self.clock.now_ms();
        self.writer.submit_events(vec![(now, PowerEventKind::Stop)]);
        self.last_event_ts = Some(now);
    }

    /// Persisted, so the choice survives restarts.
    pub fn set_paused(&mut self, paused: bool) {
        if self.paused.swap(paused, Ordering::SeqCst) == paused {
            return;
        }
        let now = self.clock.now_ms();
        let kind = if paused {
            PowerEventKind::Pause
        } else {
            PowerEventKind::Resume
        };
        self.last_event_ts = Some(now);
        self.writer.submit("pause state", move |writer| {
            writer.write_events(&[(now, kind)])?;
            writer.set_meta(META_PAUSED, if paused { "1" } else { "0" })
        });
    }

    pub fn delete_history(&mut self) {
        self.writer
            .submit("delete history", |writer| writer.delete_history());
        self.last_ts = None;
        self.last_event_ts = None;
        self.schedule = Schedule::default();
    }

    pub fn due_snapshots(&mut self) -> Due {
        if self.paused.load(Ordering::SeqCst) {
            return Due::default();
        }
        self.schedule.due(self.clock.now_ms())
    }

    pub fn tick(&mut self) {
        if self.paused.load(Ordering::SeqCst) {
            return;
        }
        let now = self.clock.now_ms();
        if let Some(gap_start) = detect_gap(
            self.last_ts,
            self.last_event_ts,
            now,
            self.config.interval_ms,
            self.config.gap_intervals,
        ) {
            self.writer.submit_events(vec![
                (gap_start, PowerEventKind::Sleep),
                (now, PowerEventKind::Wake),
            ]);
            self.last_event_ts = Some(now);
        }

        let slow = self
            .slow
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        let system = self.sample_system(now, &slow);
        let processes = self.sample_processes(now, &slow);
        if system.is_some() || !processes.is_empty() {
            self.writer.submit_batch(WriteBatch {
                ts: now,
                system,
                processes,
            });
        }
        self.last_ts = Some(now);
    }

    fn sample_system(&mut self, now: i64, slow: &SlowReadings) -> Option<SystemRow> {
        let reading = match self.system.read() {
            Ok(reading) => {
                self.failures.success("system");
                reading
            }
            Err(error) => {
                self.failures.failure("system", &error, now);
                return None;
            }
        };
        let power = slow.power.unwrap_or_default();
        Some(SystemRow {
            cpu_pct: Some(reading.cpu_pct),
            mem_used: Some(saturating_i64(reading.mem_used)),
            mem_pressure: reading.mem_pressure.map(i64::from),
            swap_used: Some(saturating_i64(reading.swap_used)),
            load1: Some(reading.load1),
            disk_free: Some(saturating_i64(reading.disk_free)),
            battery_pct: power.battery_pct,
            on_ac: power.on_ac,
            thermal_state: power.thermal_state.map(i64::from),
        })
    }

    fn sample_processes(&mut self, now: i64, slow: &SlowReadings) -> Vec<ProcessRow> {
        match self.processes.read() {
            Ok(readings) => {
                self.failures.success("processes");
                select_significant(&readings, &slow.energy, &self.config)
            }
            Err(error) => {
                self.failures.failure("processes", &error, now);
                Vec::new()
            }
        }
    }
}

fn saturating_i64(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

/// Start of a synthetic sleep gap, when the silence since the last sample is
/// long and nothing (pause, start, ...) already explains it.
pub fn detect_gap(
    last_ts: Option<i64>,
    last_event_ts: Option<i64>,
    now: i64,
    interval_ms: i64,
    gap_intervals: i64,
) -> Option<i64> {
    let last = last_ts?;
    let explained = last_event_ts.is_some_and(|event| event > last);
    (now - last > gap_intervals * interval_ms && !explained).then_some(last + interval_ms)
}

/// Keeps processes above the thresholds or in the top N by CPU or memory, and
/// folds the rest into one `other` row (always present so that every tick has
/// an anchor row for rollup arithmetic).
fn select_significant(
    readings: &[ProcessReading],
    energy: &HashMap<u32, f64>,
    config: &CollectorConfig,
) -> Vec<ProcessRow> {
    let top_by = |key: &dyn Fn(&ProcessReading) -> f64, floor: f64| -> Vec<usize> {
        let mut order: Vec<usize> = (0..readings.len()).collect();
        order.sort_by(|a, b| key(&readings[*b]).total_cmp(&key(&readings[*a])));
        order
            .into_iter()
            .filter(|index| key(&readings[*index]) > floor)
            .take(config.top_n)
            .collect()
    };
    let mut keep: Vec<bool> = readings
        .iter()
        .map(|p| p.cpu_pct >= config.cpu_threshold_pct || p.mem_bytes >= config.mem_threshold_bytes)
        .collect();
    for index in top_by(&|p| p.cpu_pct, 0.0)
        .into_iter()
        .chain(top_by(&|p| p.mem_bytes as f64, 0.0))
    {
        keep[index] = true;
    }

    let by_pid: HashMap<u32, &ProcessReading> = readings.iter().map(|p| (p.pid, p)).collect();
    let mut rows = Vec::new();
    let mut other = ProcessRow {
        identity: IdentityKey::other(),
        cpu_pct: 0.0,
        mem_bytes: 0,
        energy: None,
        threads: None,
    };
    for (reading, keep) in readings.iter().zip(keep) {
        let process_energy = energy.get(&reading.pid).copied();
        if keep {
            rows.push(ProcessRow {
                identity: IdentityKey {
                    exe_path: reading.exe_path.clone().unwrap_or_default(),
                    name: reading.name.clone(),
                    app_group: resolve_group(reading, &by_pid),
                },
                cpu_pct: reading.cpu_pct,
                mem_bytes: saturating_i64(reading.mem_bytes),
                energy: process_energy,
                threads: reading.threads.map(i64::from),
            });
        } else {
            other.cpu_pct += reading.cpu_pct;
            other.mem_bytes = other
                .mem_bytes
                .saturating_add(saturating_i64(reading.mem_bytes));
            if let Some(value) = process_energy {
                other.energy = Some(other.energy.unwrap_or(0.0) + value);
            }
        }
    }
    rows.push(other);
    rows
}

/// The owning app: from the executable's own bundle, else from the nearest
/// ancestor process that lives in one (helpers spawned by an app).
fn resolve_group(
    reading: &ProcessReading,
    by_pid: &HashMap<u32, &ProcessReading>,
) -> Option<String> {
    const MAX_HOPS: usize = 8;
    let mut current = reading;
    for _ in 0..=MAX_HOPS {
        if let Some(group) = current.exe_path.as_deref().and_then(app_group_from_path) {
            return Some(group);
        }
        current = by_pid.get(&current.parent_pid?)?;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::fakes::{Fake, FakeClock, process, system_reading};
    use crate::store::{db, spawn_writer};

    const T0: i64 = 1_700_000_000_000;
    const MB: u64 = 1024 * 1024;

    struct Harness {
        _dir: tempfile::TempDir,
        path: std::path::PathBuf,
        writer: WriterHandle,
        clock: FakeClock,
        system: Fake<SystemReading>,
        processes: Fake<Vec<ProcessReading>>,
        power: Fake<PowerReading>,
        energy: Fake<HashMap<u32, f64>>,
        slow: SlowSampler,
        collector: Collector,
    }

    impl Harness {
        fn new() -> Self {
            Self::with_config(CollectorConfig::default())
        }

        fn with_config(config: CollectorConfig) -> Self {
            let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
            let path = dir.path().join("metrics.db");
            Self::open(dir, path, FakeClock::new(T0), config)
        }

        /// Same database file, brand-new writer and collector.
        async fn restart(self) -> Self {
            self.writer.flush().await.unwrap_or_else(|e| panic!("{e}"));
            let Harness {
                _dir,
                path,
                clock,
                writer,
                collector,
                ..
            } = self;
            drop(collector);
            drop(writer);
            Self::open(_dir, path, clock, CollectorConfig::default())
        }

        fn open(
            dir: tempfile::TempDir,
            path: std::path::PathBuf,
            clock: FakeClock,
            config: CollectorConfig,
        ) -> Self {
            let writer = spawn_writer(path.clone());
            let system = Fake::new(system_reading(10.0));
            let processes = Fake::new(vec![process(1, "idle", 0.0, MB)]);
            let power = Fake::new(PowerReading::default());
            let energy = Fake::new(HashMap::new());
            let (slow, latest) = SlowSampler::new(
                Box::new(power.clone()),
                Box::new(energy.clone()),
                Arc::new(clock.clone()),
            );
            let collector = Collector::new(
                config,
                Arc::new(clock.clone()),
                Box::new(system.clone()),
                Box::new(processes.clone()),
                latest,
                writer.clone(),
            );
            Self {
                _dir: dir,
                path,
                writer,
                clock,
                system,
                processes,
                power,
                energy,
                slow,
                collector,
            }
        }

        /// Advances one interval and samples.
        fn tick(&mut self) {
            self.clock.advance(5_000);
            self.collector.tick();
        }

        async fn conn(&self) -> rusqlite::Connection {
            self.writer.flush().await.unwrap_or_else(|e| panic!("{e}"));
            db::open_read_only(&self.path).unwrap_or_else(|e| panic!("{e}"))
        }
    }

    fn scalar(conn: &rusqlite::Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap_or(-1)
    }

    #[tokio::test]
    async fn steady_collection_yields_one_sample_per_interval() {
        let mut h = Harness::new();
        for _ in 0..120 {
            h.tick();
        }
        let conn = h.conn().await;
        let samples = scalar(&conn, "SELECT COUNT(*) FROM system_sample");
        assert!((115..=125).contains(&samples), "got {samples}");
    }

    #[tokio::test]
    async fn heavy_processes_are_recorded_individually_with_path() {
        let mut h = Harness::new();
        h.processes.set(vec![
            process(1, "busy", 6.0, MB),
            process(2, "bloated", 0.1, 250 * MB),
            process(3, "idle", 0.0, MB),
        ]);
        h.tick();
        let conn = h.conn().await;
        let names: Vec<String> = conn
            .prepare("SELECT i.name || '|' || i.exe_path FROM process_sample p JOIN process_identity i ON i.id = p.identity_id ORDER BY 1")
            .and_then(|mut s| s.query_map([], |r| r.get(0))?.collect())
            .unwrap_or_default();
        assert!(names.contains(&"busy|/usr/bin/busy".to_string()));
        assert!(names.contains(&"bloated|/usr/bin/bloated".to_string()));
    }

    #[tokio::test]
    async fn hundreds_of_idle_processes_collapse_into_one_aggregated_row() {
        let mut h = Harness::with_config(CollectorConfig {
            top_n: 0,
            ..CollectorConfig::default()
        });
        h.processes.set(
            (0..500)
                .map(|n| process(n, &format!("idle{n}"), 0.0, MB))
                .collect(),
        );
        h.tick();
        let conn = h.conn().await;
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM process_sample"), 1);
        let (name, mem): (String, i64) = conn
            .query_row(
                "SELECT i.name, p.mem_bytes FROM process_sample p JOIN process_identity i ON i.id = p.identity_id",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or_default();
        assert_eq!((name.as_str(), mem), ("other", 500 * MB as i64));
    }

    #[tokio::test]
    async fn the_top_n_rule_keeps_a_bounded_number_of_rows() {
        let mut h = Harness::new();
        h.processes.set(
            (0..500)
                .map(|n| process(n, &format!("idle{n}"), 0.0, MB + u64::from(n)))
                .collect(),
        );
        h.tick();
        let conn = h.conn().await;
        // 15 largest by memory + the aggregate.
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM process_sample"), 16);
    }

    #[tokio::test]
    async fn a_restarted_process_keeps_one_identity() {
        let mut h = Harness::new();
        h.processes.set(vec![process(100, "Slack", 5.0, 300 * MB)]);
        h.tick();
        h.processes.set(vec![process(9999, "Slack", 5.0, 300 * MB)]);
        h.tick();
        let conn = h.conn().await;
        assert_eq!(
            scalar(
                &conn,
                "SELECT COUNT(*) FROM process_identity WHERE name = 'Slack'"
            ),
            1
        );
        assert_eq!(
            scalar(
                &conn,
                "SELECT COUNT(DISTINCT identity_id) FROM process_sample p JOIN process_identity i ON i.id = p.identity_id WHERE i.name = 'Slack'"
            ),
            1
        );
    }

    #[tokio::test]
    async fn helpers_are_attributed_to_the_parent_application() {
        let mut h = Harness::new();
        let mut parent = process(10, "Browser", 5.0, 300 * MB);
        parent.exe_path = Some("/Applications/Browser.app/Contents/MacOS/Browser".into());
        let mut nested = process(11, "Browser Helper", 5.0, 300 * MB);
        nested.exe_path = Some(
            "/Applications/Browser.app/Contents/Frameworks/Browser Helper.app/Contents/MacOS/Browser Helper"
                .into(),
        );
        // A helper whose own path says nothing: the parent chain decides.
        let mut orphan = process(12, "xpc-helper", 5.0, 300 * MB);
        orphan.exe_path = Some("/usr/libexec/xpc-helper".into());
        orphan.parent_pid = Some(11);
        h.processes.set(vec![parent, nested, orphan]);
        h.tick();
        let conn = h.conn().await;
        assert_eq!(
            scalar(
                &conn,
                "SELECT COUNT(*) FROM process_identity WHERE app_group = 'Browser'"
            ),
            3
        );
    }

    #[tokio::test]
    async fn eight_hours_of_sleep_is_a_gap_not_idle_samples() {
        let mut h = Harness::new();
        h.tick();
        h.tick();
        h.clock.advance(8 * 3_600_000);
        h.tick();
        h.tick();
        let conn = h.conn().await;
        let events: Vec<(i64, String)> = conn
            .prepare("SELECT ts, kind FROM power_event ORDER BY ts")
            .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
            .unwrap_or_default();
        assert_eq!(events.len(), 2, "{events:?}");
        assert_eq!(events[0].1, "sleep");
        assert_eq!(events[1].1, "wake");
        let (sleep_ts, wake_ts) = (events[0].0, events[1].0);
        assert!(wake_ts - sleep_ts > 7 * 3_600_000);
        let inside = scalar(
            &conn,
            &format!("SELECT COUNT(*) FROM system_sample WHERE ts > {sleep_ts} AND ts < {wake_ts}"),
        );
        assert_eq!(inside, 0);
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM system_sample"), 4);
    }

    #[test]
    fn short_hiccups_and_explained_silences_are_not_gaps() {
        assert_eq!(detect_gap(Some(0), None, 15_000, 5_000, 3), None);
        assert_eq!(detect_gap(Some(0), None, 15_001, 5_000, 3), Some(5_000));
        // A resume after the last sample already explains the silence.
        assert_eq!(detect_gap(Some(0), Some(100), 60_000, 5_000, 3), None);
        assert_eq!(detect_gap(None, None, 60_000, 5_000, 3), None);
    }

    #[tokio::test]
    async fn paused_collection_writes_nothing_and_survives_a_restart() {
        let mut h = Harness::new();
        h.tick();
        h.collector.set_paused(true);
        for _ in 0..10 {
            h.tick();
        }
        assert_eq!(
            scalar(&h.conn().await, "SELECT COUNT(*) FROM system_sample"),
            1
        );

        let mut h = h.restart().await;
        let state = h
            .writer
            .call(|w| w.startup_state())
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        assert!(state.paused);
        h.collector.start(state);
        for _ in 0..10 {
            h.tick();
        }
        assert_eq!(
            scalar(&h.conn().await, "SELECT COUNT(*) FROM system_sample"),
            1
        );

        h.collector.set_paused(false);
        h.tick();
        let conn = h.conn().await;
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM system_sample"), 2);
        let kinds: Vec<String> = conn
            .prepare("SELECT kind FROM power_event ORDER BY ts, rowid")
            .and_then(|mut s| s.query_map([], |r| r.get(0))?.collect())
            .unwrap_or_default();
        assert_eq!(kinds, vec!["pause", "start", "resume"]);
        // Resuming is itself the marker: no spurious sleep gap.
        assert!(!kinds.contains(&"sleep".to_string()));
    }

    #[tokio::test]
    async fn an_unclean_shutdown_is_closed_with_a_stop_event() {
        let mut h = Harness::new();
        h.collector.start(StartupState::default());
        h.tick();
        h.tick();
        h.writer.flush().await.unwrap_or_else(|e| panic!("{e}"));

        // Crash: no stop was written. A later run notices and closes the silence.
        let mut h = h.restart().await;
        h.clock.advance(3_600_000);
        let state = h
            .writer
            .call(|w| w.startup_state())
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        h.collector.start(state);
        let conn = h.conn().await;
        let kinds: Vec<String> = conn
            .prepare("SELECT kind FROM power_event ORDER BY ts, rowid")
            .and_then(|mut s| s.query_map([], |r| r.get(0))?.collect())
            .unwrap_or_default();
        assert_eq!(kinds, vec!["start", "stop", "start"]);
    }

    #[tokio::test]
    async fn a_failing_source_does_not_stop_the_other_signals() {
        let mut h = Harness::new();
        h.processes.fail("sysinfo exploded");
        for _ in 0..100 {
            h.tick();
        }
        let conn = h.conn().await;
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM system_sample"), 100);
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM process_sample"), 0);

        // Recovery resumes process rows, and the 100 failures were logged once.
        h.processes.set(vec![process(1, "busy", 50.0, MB)]);
        h.tick();
        assert!(scalar(&h.conn().await, "SELECT COUNT(*) FROM process_sample") > 0);
    }

    #[tokio::test]
    async fn repeated_failures_are_rate_limited() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let writer = spawn_writer(dir.path().join("m.db"));
        let clock = FakeClock::new(T0);
        let processes = Fake::new(Vec::<ProcessReading>::new());
        processes.fail("boom");
        let mut collector = Collector::new(
            CollectorConfig::default(),
            Arc::new(clock.clone()),
            Box::new(Fake::new(system_reading(1.0))),
            Box::new(processes),
            SharedSlow::default(),
            writer,
        );
        for _ in 0..200 {
            clock.advance(5_000);
            collector.tick();
        }
        // 200 ticks span ~17 minutes: one initial line plus one summary at 10 minutes.
        assert_eq!(collector.failures().emitted(), 2);
    }

    #[tokio::test]
    async fn a_failing_system_source_still_records_processes() {
        let mut h = Harness::new();
        h.system.fail("host_statistics failed");
        h.processes.set(vec![process(1, "busy", 50.0, MB)]);
        for _ in 0..10 {
            h.tick();
        }
        let conn = h.conn().await;
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM system_sample"), 0);
        assert_eq!(
            scalar(&conn, "SELECT COUNT(DISTINCT ts) FROM process_sample"),
            10
        );
        assert_eq!(h.collector.failures().emitted(), 1);
    }

    #[tokio::test]
    async fn a_machine_without_a_battery_records_empty_battery_fields_quietly() {
        let mut h = Harness::new();
        h.power.set(PowerReading {
            battery_pct: None,
            on_ac: Some(true),
            thermal_state: Some(0),
        });
        h.slow.refresh();
        for _ in 0..20 {
            h.tick();
        }
        let conn = h.conn().await;
        assert_eq!(
            scalar(
                &conn,
                "SELECT COUNT(*) FROM system_sample WHERE battery_pct IS NULL AND on_ac = 1"
            ),
            20
        );
        assert_eq!(h.slow.failures().emitted(), 0);
    }

    #[tokio::test]
    async fn a_failing_power_source_leaves_battery_empty_and_logs_once() {
        let mut h = Harness::new();
        h.power.fail("pmset missing");
        for _ in 0..50 {
            h.slow.refresh();
            h.clock.advance(60_000);
        }
        h.tick();
        assert_eq!(h.slow.failures().emitted(), 5);
        let conn = h.conn().await;
        assert_eq!(
            scalar(
                &conn,
                "SELECT COUNT(*) FROM system_sample WHERE battery_pct IS NULL"
            ),
            1
        );
    }

    #[tokio::test]
    async fn energy_readings_attach_to_matching_processes_and_the_remainder() {
        let mut h = Harness::with_config(CollectorConfig {
            top_n: 0,
            ..CollectorConfig::default()
        });
        h.processes.set(vec![
            process(1, "busy", 50.0, MB),
            process(2, "idle", 0.0, MB),
        ]);
        h.energy.set(HashMap::from([(1, 20.0), (2, 1.5)]));
        h.slow.refresh();
        h.tick();
        let conn = h.conn().await;
        let rows: Vec<(String, f64)> = conn
            .prepare("SELECT i.name, p.energy FROM process_sample p JOIN process_identity i ON i.id = p.identity_id ORDER BY 1")
            .and_then(|mut s| s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
            .unwrap_or_default();
        assert_eq!(
            rows,
            vec![("busy".to_string(), 20.0), ("other".to_string(), 1.5)]
        );
    }

    #[tokio::test]
    async fn snapshots_follow_the_fake_clock() {
        let mut h = Harness::new();
        assert!(h.collector.due_snapshots().login_items);
        assert!(!h.collector.due_snapshots().login_items);
        h.clock.advance(59 * 60_000);
        assert!(!h.collector.due_snapshots().login_items);
        h.clock.advance(60_000);
        assert!(h.collector.due_snapshots().login_items);
        h.collector.set_paused(true);
        h.clock.advance(2 * 3_600_000);
        assert_eq!(h.collector.due_snapshots(), Due::default());
    }

    #[tokio::test]
    async fn deleting_history_starts_fresh_without_a_phantom_gap() {
        let mut h = Harness::new();
        h.tick();
        h.collector.set_paused(true);
        h.collector.set_paused(false);
        h.collector.delete_history();
        h.clock.advance(3_600_000);
        h.tick();
        let conn = h.conn().await;
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM power_event"), 0);
        assert_eq!(scalar(&conn, "SELECT COUNT(*) FROM system_sample"), 1);
    }
}
