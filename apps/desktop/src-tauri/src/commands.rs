//! Tauri commands and events. Types are exported to TypeScript by tauri-specta.

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::sidecar::{Endpoint, SidecarState, SupervisorHandle};

/// Emitted whenever the agent sidecar changes state.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStateChanged {
    pub state: SidecarState,
}

#[tauri::command]
#[specta::specta]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
#[specta::specta]
pub fn get_sidecar_state(supervisor: State<'_, SupervisorHandle>) -> SidecarState {
    supervisor.state()
}

/// Address and per-launch token of the sidecar. Fails unless it is ready.
#[tauri::command]
#[specta::specta]
pub fn get_sidecar_endpoint(supervisor: State<'_, SupervisorHandle>) -> AppResult<Endpoint> {
    supervisor.endpoint()
}

/// Asks the supervisor to try again after it gave up.
#[tauri::command]
#[specta::specta]
pub fn retry_sidecar(supervisor: State<'_, SupervisorHandle>) {
    supervisor.retry();
}

// ---- Metrics ---------------------------------------------------------------

use std::path::PathBuf;
use std::sync::Arc;

use crate::collector::{Clock, CollectorHandle};
use crate::store::types::{
    CollectionStatus, DiskUsageSnapshot, LoginItemRecord, SeriesRequest, SeriesResponse, TopEntry,
    TopRequest,
};
use crate::store::{StoreResult, db_size_bytes, open_read_only, query};

/// Everything the metrics commands need; managed by Tauri at startup.
pub struct MetricsState {
    pub db_path: PathBuf,
    pub collector: CollectorHandle,
    pub clock: Arc<dyn Clock>,
}

impl MetricsState {
    pub async fn status(&self) -> AppResult<CollectionStatus> {
        let last_sample_ts = self
            .read(|conn, _| query::last_sample_ts(conn))
            .await?
            .map(|ts| ts as f64);
        Ok(CollectionStatus {
            paused: self.collector.is_paused(),
            last_sample_ts,
            db_size_bytes: db_size_bytes(&self.db_path) as f64,
            sample_interval_ms: self.collector.interval_ms() as f64,
        })
    }

    /// Runs a query on a short-lived read-only connection, off the async threads.
    async fn read<T, F>(&self, query: F) -> AppResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&rusqlite::Connection, i64) -> StoreResult<T> + Send + 'static,
    {
        let path = self.db_path.clone();
        let now = self.clock.now_ms();
        tokio::task::spawn_blocking(move || {
            let conn = open_read_only(&path)?;
            query(&conn, now)
        })
        .await
        .map_err(|error| AppError::Internal(error.to_string()))?
        .map_err(AppError::from)
    }
}

/// A metric over a time range. The resolution is chosen automatically and the
/// result never exceeds 2000 points; sleep, pause and downtime come back as gaps.
#[tauri::command]
#[specta::specta]
pub async fn query_series(
    state: State<'_, MetricsState>,
    request: SeriesRequest,
) -> AppResult<SeriesResponse> {
    state
        .read(move |conn, now| query::query_series(conn, &request, now))
        .await
}

/// Highest consumers of a metric over a range, by process or by application.
#[tauri::command]
#[specta::specta]
pub async fn top_consumers(
    state: State<'_, MetricsState>,
    request: TopRequest,
) -> AppResult<Vec<TopEntry>> {
    state
        .read(move |conn, now| query::top_consumers(conn, &request, now))
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn list_login_items(state: State<'_, MetricsState>) -> AppResult<Vec<LoginItemRecord>> {
    state.read(|conn, _| query::list_login_items(conn)).await
}

#[tauri::command]
#[specta::specta]
pub async fn disk_usage(state: State<'_, MetricsState>) -> AppResult<DiskUsageSnapshot> {
    state.read(|conn, _| query::latest_disk_usage(conn)).await
}

#[tauri::command]
#[specta::specta]
pub async fn collection_status(state: State<'_, MetricsState>) -> AppResult<CollectionStatus> {
    state.status().await
}

/// Pause or resume collection; the choice persists across restarts.
#[tauri::command]
#[specta::specta]
pub async fn set_collection_paused(state: State<'_, MetricsState>, paused: bool) -> AppResult<()> {
    Ok(state.collector.set_paused(paused).await?)
}

/// Irreversibly removes all recorded history. The UI must confirm first.
#[tauri::command]
#[specta::specta]
pub async fn delete_history(state: State<'_, MetricsState>) -> AppResult<()> {
    Ok(state.collector.delete_history().await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::fakes::{Fake, process, system_reading};
    use crate::collector::sampler::{Collector, CollectorConfig, SlowSampler};
    use crate::collector::sources::{PowerReading, SystemClock};
    use crate::collector::{CollectorTimings, collector_channel};
    use crate::store::spawn_writer;
    use crate::store::types::{DiskEntry, LoginItem};

    fn state() -> (tempfile::TempDir, MetricsState) {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let db_path = dir.path().join("metrics.db");
        let writer = spawn_writer(db_path.clone());
        let clock: Arc<dyn Clock> = Arc::new(SystemClock);
        let (slow, readings) = SlowSampler::new(
            Box::new(Fake::new(PowerReading::default())),
            Box::new(Fake::new(std::collections::HashMap::new())),
            Arc::clone(&clock),
        );
        let collector = Collector::new(
            CollectorConfig::default(),
            Arc::clone(&clock),
            Box::new(Fake::new(system_reading(5.0))),
            Box::new(Fake::new(vec![process(1, "busy", 50.0, 1024)])),
            readings,
            writer.clone(),
        );
        let (collector, runner) = collector_channel(
            collector,
            slow,
            Arc::new(Fake::new(Vec::<LoginItem>::new())),
            Arc::new(Fake::new(Vec::<DiskEntry>::new())),
            writer,
            Arc::clone(&clock),
            CollectorTimings::default(),
        );
        tokio::spawn(runner.run());
        (
            dir,
            MetricsState {
                db_path,
                collector,
                clock,
            },
        )
    }

    #[tokio::test]
    async fn status_reports_size_interval_and_the_paused_flag() {
        let (_dir, state) = state();
        // The writer creates the file on its own thread; wait until it is queryable.
        let mut status = state.status().await;
        for _ in 0..200 {
            if status.is_ok() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            status = state.status().await;
        }
        let status = status.unwrap_or_else(|e| panic!("{e}"));
        assert!(
            status.db_size_bytes > 0.0,
            "the command returns the file size"
        );
        assert_eq!(status.sample_interval_ms, 5000.0);
        assert!(!status.paused);

        state
            .collector
            .set_paused(true)
            .await
            .unwrap_or_else(|e| panic!("{e}"));
        let status = state.status().await.unwrap_or_else(|e| panic!("{e}"));
        assert!(status.paused);
    }
}
