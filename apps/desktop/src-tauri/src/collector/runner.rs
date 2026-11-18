//! The async loop that drives a `Collector` and exposes a handle to control it.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tokio::sync::{mpsc, oneshot};
use tokio::time::{Instant, MissedTickBehavior, interval, interval_at};

use super::sampler::{Collector, SlowSampler};
use super::snapshots::{snapshot_disk_usage, snapshot_login_items};
use super::sources::{Clock, DiskUsageSource, LoginItemSource};
use crate::store::rollup::Retention;
use crate::store::{StoreError, StoreResult, WriterHandle};

#[derive(Debug, Clone, Copy)]
pub struct CollectorTimings {
    pub sample: Duration,
    /// Cadence of the shell-out signals (battery, thermal, energy impact).
    pub slow: Duration,
    pub maintain: Duration,
    pub disk_budget: Duration,
}

impl Default for CollectorTimings {
    fn default() -> Self {
        Self {
            sample: Duration::from_secs(5),
            // `top` costs about 0.6 CPU-seconds per call, so 60s keeps its share
            // near 1% of a core; 30s would double it.
            slow: Duration::from_secs(60),
            maintain: Duration::from_secs(60),
            // A full walk takes ~20s on a busy home folder; the margin covers a
            // loaded machine, since the walk runs at throttled I/O priority.
            disk_budget: Duration::from_secs(300),
        }
    }
}

enum Control {
    SetPaused(bool, oneshot::Sender<StoreResult<()>>),
    DeleteHistory(oneshot::Sender<StoreResult<()>>),
    Shutdown(oneshot::Sender<()>),
}

/// Cloneable remote control for the running collector.
#[derive(Clone)]
pub struct CollectorHandle {
    control: mpsc::UnboundedSender<Control>,
    paused: Arc<AtomicBool>,
    interval_ms: i64,
}

impl CollectorHandle {
    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    pub fn interval_ms(&self) -> i64 {
        self.interval_ms
    }

    pub async fn set_paused(&self, paused: bool) -> StoreResult<()> {
        self.request(|reply| Control::SetPaused(paused, reply))
            .await?
    }

    /// Wipes recorded history; collection carries on from a clean slate.
    pub async fn delete_history(&self) -> StoreResult<()> {
        self.request(Control::DeleteHistory).await?
    }

    /// Records a clean `stop` and ends the loop.
    pub async fn shutdown(&self) {
        let _ = self.request(Control::Shutdown).await;
    }

    async fn request<T>(
        &self,
        build: impl FnOnce(oneshot::Sender<T>) -> Control,
    ) -> StoreResult<T> {
        let (reply, response) = oneshot::channel();
        self.control
            .send(build(reply))
            .map_err(|_| StoreError::WriterClosed)?;
        response.await.map_err(|_| StoreError::WriterClosed)
    }
}

pub struct CollectorRunner {
    collector: Collector,
    slow: SlowSampler,
    login_items: Arc<dyn LoginItemSource>,
    disk_usage: Arc<dyn DiskUsageSource>,
    writer: WriterHandle,
    clock: Arc<dyn Clock>,
    timings: CollectorTimings,
    control: mpsc::UnboundedReceiver<Control>,
}

pub fn collector_channel(
    collector: Collector,
    slow: SlowSampler,
    login_items: Arc<dyn LoginItemSource>,
    disk_usage: Arc<dyn DiskUsageSource>,
    writer: WriterHandle,
    clock: Arc<dyn Clock>,
    timings: CollectorTimings,
) -> (CollectorHandle, CollectorRunner) {
    let (tx, rx) = mpsc::unbounded_channel();
    let handle = CollectorHandle {
        control: tx,
        paused: collector.paused_flag(),
        interval_ms: collector.interval_ms(),
    };
    let runner = CollectorRunner {
        collector,
        slow,
        login_items,
        disk_usage,
        writer,
        clock,
        timings,
        control: rx,
    };
    (handle, runner)
}

impl CollectorRunner {
    pub async fn run(mut self) {
        let previous = self
            .writer
            .call(|writer| writer.startup_state())
            .await
            .unwrap_or_else(|error| {
                tracing::error!(%error, "could not read the previous collector state");
                Default::default()
            });
        self.collector.start(previous);

        // First slow reading before the first sample, so that it has battery
        // and thermal data. This only delays the collector task, not app startup.
        let Some(slow) = refresh_slow(self.slow).await else {
            return;
        };
        let paused = self.collector.paused_flag();
        tokio::spawn(slow_loop(slow, self.timings.slow, paused));

        let mut sample = interval(self.timings.sample);
        sample.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut maintain = interval(self.timings.maintain);
        maintain.set_missed_tick_behavior(MissedTickBehavior::Skip);

        let mut collector = self.collector;
        loop {
            tokio::select! {
                biased;
                request = self.control.recv() => {
                    let Some(request) = request else { return };
                    match request {
                        Control::SetPaused(paused, reply) => {
                            collector.set_paused(paused);
                            let _ = reply.send(self.writer.flush().await);
                        }
                        Control::DeleteHistory(reply) => {
                            collector.delete_history();
                            let _ = reply.send(self.writer.flush().await);
                        }
                        Control::Shutdown(reply) => {
                            collector.shutdown();
                            let _ = self.writer.flush().await;
                            let _ = reply.send(());
                            return;
                        }
                    }
                }
                _ = maintain.tick() => {
                    let now = self.clock.now_ms();
                    self.writer.submit("maintenance", move |writer| {
                        writer.maintain(now, &Retention::default())
                    });
                }
                _ = sample.tick() => {
                    let Some(next) = tick_blocking(collector).await else { return };
                    collector = next;
                    let due = collector.due_snapshots();
                    let ts = self.clock.now_ms();
                    if due.login_items {
                        let source = Arc::clone(&self.login_items);
                        let writer = self.writer.clone();
                        tokio::task::spawn_blocking(move || {
                            if let Err(error) = snapshot_login_items(&*source, ts, &writer) {
                                tracing::warn!(%error, "login item snapshot failed");
                            }
                        });
                    }
                    if due.disk_usage {
                        let source = Arc::clone(&self.disk_usage);
                        let writer = self.writer.clone();
                        let budget = self.timings.disk_budget;
                        tokio::task::spawn_blocking(move || {
                            if let Err(error) = snapshot_disk_usage(&*source, budget, ts, &writer) {
                                tracing::warn!(%error, "disk usage snapshot failed");
                            }
                        });
                    }
                }
            }
        }
    }
}

/// Sampling touches sysinfo and may take tens of milliseconds, so it runs on a
/// blocking thread. The collector moves there and back.
async fn tick_blocking(mut collector: Collector) -> Option<Collector> {
    tokio::task::spawn_blocking(move || {
        collector.tick();
        collector
    })
    .await
    .map_err(|error| tracing::error!(%error, "collector tick panicked; stopping collection"))
    .ok()
}

async fn refresh_slow(mut slow: SlowSampler) -> Option<SlowSampler> {
    tokio::task::spawn_blocking(move || {
        slow.refresh();
        slow
    })
    .await
    .map_err(|error| tracing::error!(%error, "slow sampler panicked"))
    .ok()
}

async fn slow_loop(mut slow: SlowSampler, period: Duration, paused: Arc<AtomicBool>) {
    let mut ticker = interval_at(Instant::now() + period, period);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        ticker.tick().await;
        if paused.load(Ordering::SeqCst) {
            continue;
        }
        match refresh_slow(slow).await {
            Some(next) => slow = next,
            None => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::fakes::{Fake, process, system_reading};
    use crate::collector::sampler::CollectorConfig;
    use crate::collector::sources::{PowerReading, SystemClock};
    use crate::store::spawn_writer;
    use crate::store::types::{DiskEntry, LoginItem};

    struct Rig {
        _dir: tempfile::TempDir,
        path: std::path::PathBuf,
        handle: CollectorHandle,
        writer: WriterHandle,
    }

    /// Runs the real loop (fake sources, wall clock) long enough to exercise
    /// the control channel; the tests never depend on how many ticks happen.
    fn start() -> Rig {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let path = dir.path().join("metrics.db");
        let writer = spawn_writer(path.clone());
        let clock: Arc<dyn Clock> = Arc::new(SystemClock);
        let (slow, latest) = SlowSampler::new(
            Box::new(Fake::new(PowerReading::default())),
            Box::new(Fake::new(std::collections::HashMap::new())),
            Arc::clone(&clock),
        );
        let collector = Collector::new(
            CollectorConfig::default(),
            Arc::clone(&clock),
            Box::new(Fake::new(system_reading(5.0))),
            Box::new(Fake::new(vec![process(1, "busy", 50.0, 1024)])),
            latest,
            writer.clone(),
        );
        let (handle, runner) = collector_channel(
            collector,
            slow,
            Arc::new(Fake::new(Vec::<LoginItem>::new())),
            Arc::new(Fake::new(Vec::<DiskEntry>::new())),
            writer.clone(),
            clock,
            CollectorTimings::default(),
        );
        tokio::spawn(runner.run());
        Rig {
            _dir: dir,
            path,
            handle,
            writer,
        }
    }

    fn kinds(rig: &Rig) -> Vec<String> {
        let conn = crate::store::open_read_only(&rig.path).unwrap_or_else(|e| panic!("{e}"));
        conn.prepare("SELECT kind FROM power_event ORDER BY ts, rowid")
            .and_then(|mut s| s.query_map([], |r| r.get(0))?.collect())
            .unwrap_or_default()
    }

    #[tokio::test]
    async fn pause_resume_and_shutdown_are_recorded() {
        let rig = start();
        rig.handle
            .set_paused(true)
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        assert!(rig.handle.is_paused());
        rig.handle
            .set_paused(false)
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        assert!(!rig.handle.is_paused());
        rig.handle.shutdown().await;
        rig.writer.flush().await.unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(kinds(&rig), vec!["start", "pause", "resume", "stop"]);
    }

    #[tokio::test]
    async fn the_paused_choice_is_persisted() {
        let rig = start();
        rig.handle
            .set_paused(true)
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        let state = rig
            .writer
            .call(|w| w.startup_state())
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        assert!(state.paused);
    }

    #[tokio::test]
    async fn deleting_history_clears_everything_but_keeps_collecting() {
        let rig = start();
        // Let the first sample land, then wipe.
        for _ in 0..200 {
            let has_sample = crate::store::open_read_only(&rig.path)
                .ok()
                .and_then(|c| {
                    c.query_row("SELECT COUNT(*) FROM system_sample", [], |r| {
                        r.get::<_, i64>(0)
                    })
                    .ok()
                })
                .unwrap_or(0)
                > 0;
            if has_sample {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        rig.handle
            .set_paused(true)
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        rig.handle
            .delete_history()
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        let conn = crate::store::open_read_only(&rig.path).unwrap_or_else(|e| panic!("{e}"));
        let remaining: i64 = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM system_sample) + (SELECT COUNT(*) FROM process_sample) \
                 + (SELECT COUNT(*) FROM power_event) + (SELECT COUNT(*) FROM process_identity)",
                [],
                |r| r.get(0),
            )
            .unwrap_or(-1);
        assert_eq!(remaining, 0);
        // The paused setting is not history: it survives the wipe.
        assert!(rig.handle.is_paused());
    }
}
