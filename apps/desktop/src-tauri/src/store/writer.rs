//! The single writer. One blocking task owns the read-write connection; every
//! other component sends it jobs, so SQLite never sees concurrent writers.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use tokio::sync::{mpsc, oneshot};

use super::identity::IdentityCache;
use super::rollup::{self, Retention};
use super::types::{DiskEntry, LoginItem, PowerEventKind, WriteBatch};
use super::{StoreError, StoreResult, db};

pub const META_PAUSED: &str = "collection_paused";
pub const META_LAST_DISK_SNAPSHOT: &str = "last_disk_snapshot_ts";

type Job = Box<dyn FnOnce(&mut Writer) + Send>;

/// What the collector needs to know about the previous run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct StartupState {
    pub last_sample_ts: Option<i64>,
    pub last_event_ts: Option<i64>,
    pub paused: bool,
    pub last_disk_snapshot_ts: Option<i64>,
}

pub struct Writer {
    conn: Connection,
    identities: IdentityCache,
}

impl Writer {
    pub fn open(path: &Path) -> StoreResult<Self> {
        Ok(Self::from_connection(db::open_read_write(path)?))
    }

    pub fn from_connection(conn: Connection) -> Self {
        Self {
            conn,
            identities: IdentityCache::default(),
        }
    }

    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    pub fn write_batch(&mut self, batch: &WriteBatch) -> StoreResult<()> {
        let tx = self.conn.transaction()?;
        if let Some(system) = &batch.system {
            tx.prepare_cached(
                "INSERT OR REPLACE INTO system_sample(ts, cpu_pct, mem_used, mem_pressure, \
                 swap_used, load1, disk_free, battery_pct, on_ac, thermal_state) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )?
            .execute(params![
                batch.ts,
                system.cpu_pct,
                system.mem_used,
                system.mem_pressure,
                system.swap_used,
                system.load1,
                system.disk_free,
                system.battery_pct,
                system.on_ac,
                system.thermal_state,
            ])?;
        }
        for process in &batch.processes {
            let id = self.identities.resolve(&tx, &process.identity)?;
            tx.prepare_cached(
                "INSERT OR REPLACE INTO process_sample(ts, identity_id, cpu_pct, mem_bytes, \
                 energy, threads) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?
            .execute(params![
                batch.ts,
                id,
                process.cpu_pct,
                process.mem_bytes,
                process.energy,
                process.threads
            ])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn write_events(&mut self, events: &[(i64, PowerEventKind)]) -> StoreResult<()> {
        let tx = self.conn.transaction()?;
        for (ts, kind) in events {
            tx.execute(
                "INSERT INTO power_event(ts, kind) VALUES (?1, ?2)",
                params![ts, kind.as_str()],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// `first_seen` is carried over from earlier snapshots so a new item can be
    /// told apart from one that was merely re-listed.
    pub fn write_login_items(&mut self, ts: i64, items: &[LoginItem]) -> StoreResult<()> {
        let tx = self.conn.transaction()?;
        for item in items {
            let first_seen: Option<i64> = tx
                .query_row(
                    "SELECT MIN(first_seen) FROM login_item_snapshot WHERE label = ?1 AND path = ?2",
                    params![item.label, item.path],
                    |row| row.get(0),
                )
                .optional()?
                .flatten();
            tx.execute(
                "INSERT INTO login_item_snapshot(ts, label, path, kind, enabled, first_seen) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    ts,
                    item.label,
                    item.path,
                    item.kind.as_str(),
                    item.enabled,
                    first_seen.unwrap_or(ts)
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn write_disk_usage(&mut self, ts: i64, entries: &[DiskEntry]) -> StoreResult<()> {
        let tx = self.conn.transaction()?;
        for entry in entries {
            // Stored as signed 64-bit; no real folder comes near 2^63 bytes.
            let bytes = entry.bytes.map(|b| i64::try_from(b).unwrap_or(i64::MAX));
            tx.execute(
                "INSERT INTO disk_usage_snapshot(ts, path, bytes) VALUES (?1, ?2, ?3)",
                params![ts, entry.path, bytes],
            )?;
        }
        set_meta_tx(&tx, META_LAST_DISK_SNAPSHOT, &ts.to_string())?;
        tx.commit()?;
        Ok(())
    }

    pub fn set_meta(&self, key: &str, value: &str) -> StoreResult<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO meta(key, value) VALUES (?1, ?2)",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_meta(&self, key: &str) -> StoreResult<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn startup_state(&self) -> StoreResult<StartupState> {
        let last_sample_ts =
            self.conn
                .query_row("SELECT MAX(ts) FROM system_sample", [], |row| row.get(0))?;
        let last_event_ts = self
            .conn
            .query_row("SELECT MAX(ts) FROM power_event", [], |row| row.get(0))?;
        Ok(StartupState {
            last_sample_ts,
            last_event_ts,
            paused: self.get_meta(META_PAUSED)?.as_deref() == Some("1"),
            last_disk_snapshot_ts: self
                .get_meta(META_LAST_DISK_SNAPSHOT)?
                .and_then(|v| v.parse().ok()),
        })
    }

    /// Rollups first, then retention: expiry never sees data that is not summarized.
    pub fn maintain(&mut self, now_ms: i64, retention: &Retention) -> StoreResult<()> {
        rollup::maintain(&mut self.conn, now_ms, retention)
    }

    /// Removes all history and keeps the schema and settings (e.g. paused).
    pub fn delete_history(&mut self) -> StoreResult<()> {
        let tx = self.conn.transaction()?;
        for table in [
            "system_sample",
            "process_sample",
            "system_rollup_1m",
            "system_rollup_1h",
            "process_rollup_1m",
            "process_rollup_1h",
            "login_item_snapshot",
            "disk_usage_snapshot",
            "power_event",
            "process_identity",
        ] {
            tx.execute(&format!("DELETE FROM {table}"), [])?;
        }
        tx.execute(
            "DELETE FROM meta WHERE key NOT IN ('schema_version', ?1)",
            [META_PAUSED],
        )?;
        tx.commit()?;
        self.identities.clear();
        self.conn
            .execute_batch("PRAGMA incremental_vacuum; PRAGMA wal_checkpoint(TRUNCATE);")?;
        Ok(())
    }
}

fn set_meta_tx(tx: &Transaction<'_>, key: &str, value: &str) -> StoreResult<()> {
    tx.execute(
        "INSERT OR REPLACE INTO meta(key, value) VALUES (?1, ?2)",
        params![key, value],
    )?;
    Ok(())
}

/// Cheap, cloneable sender to the writer task.
#[derive(Clone)]
pub struct WriterHandle {
    jobs: mpsc::UnboundedSender<Job>,
    path: Arc<PathBuf>,
    /// Set once the "writer is gone" error was logged, so a dead writer does
    /// not add a log line per sample.
    closed_logged: Arc<AtomicBool>,
}

impl WriterHandle {
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Runs `job` on the writer and waits for its result.
    pub async fn call<T, F>(&self, job: F) -> StoreResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut Writer) -> StoreResult<T> + Send + 'static,
    {
        let (reply, response) = oneshot::channel();
        let wrapped: Job = Box::new(move |writer| {
            // The caller may have given up waiting; nothing to do then.
            let _ = reply.send(job(writer));
        });
        self.jobs
            .send(wrapped)
            .map_err(|_| StoreError::WriterClosed)?;
        response.await.map_err(|_| StoreError::WriterClosed)?
    }

    /// Queues `job` without waiting. Failures are logged, never raised: the
    /// sampling loop must keep going.
    pub fn submit<F>(&self, what: &'static str, job: F)
    where
        F: FnOnce(&mut Writer) -> StoreResult<()> + Send + 'static,
    {
        let wrapped: Job = Box::new(move |writer| {
            if let Err(error) = job(writer) {
                tracing::error!(%error, what, "metrics write failed");
            }
        });
        if self.jobs.send(wrapped).is_err() && !self.closed_logged.swap(true, Ordering::Relaxed) {
            tracing::error!(
                what,
                "metrics writer is not running; samples are being dropped"
            );
        }
    }

    pub fn submit_batch(&self, batch: WriteBatch) {
        self.submit("sample batch", move |w| w.write_batch(&batch));
    }

    pub fn submit_events(&self, events: Vec<(i64, PowerEventKind)>) {
        self.submit("power events", move |w| w.write_events(&events));
    }

    /// Resolves once every job queued before this call has run.
    pub async fn flush(&self) -> StoreResult<()> {
        self.call(|_| Ok(())).await
    }
}

/// The receiving half; run it on a blocking thread.
pub struct WriterTask {
    path: PathBuf,
    jobs: mpsc::UnboundedReceiver<Job>,
}

impl WriterTask {
    pub fn run(mut self) {
        let mut writer = match Writer::open(&self.path) {
            Ok(writer) => writer,
            Err(error) => {
                tracing::error!(%error, path = %self.path.display(), "failed to open metrics database");
                // Dropping the receiver makes every later call fail with `WriterClosed`.
                return;
            }
        };
        while let Some(job) = self.jobs.blocking_recv() {
            job(&mut writer);
        }
    }
}

/// Creates both halves without needing an async runtime; the caller runs the
/// task via `spawn_blocking` (or `std::thread`).
pub fn writer_channel(path: PathBuf) -> (WriterHandle, WriterTask) {
    let (jobs, rx) = mpsc::unbounded_channel();
    let handle = WriterHandle {
        jobs,
        path: Arc::new(path.clone()),
        closed_logged: Arc::new(AtomicBool::new(false)),
    };
    (handle, WriterTask { path, jobs: rx })
}

/// Opens the database on a blocking task of the current tokio runtime.
pub fn spawn_writer(path: PathBuf) -> WriterHandle {
    let (handle, task) = writer_channel(path);
    tokio::task::spawn_blocking(move || task.run());
    handle
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::test_support::{process_row, system_row};

    fn batch(ts: i64) -> WriteBatch {
        WriteBatch {
            ts,
            system: Some(system_row(10.0)),
            processes: (0..20)
                .map(|n| process_row(&format!("p{n}"), 1.0, 1000))
                .collect(),
        }
    }

    #[test]
    fn every_table_and_index_exists_after_open() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let writer = Writer::open(&dir.path().join("metrics.db")).unwrap_or_else(|e| panic!("{e}"));
        let names = |kind: &str| -> Vec<String> {
            let mut stmt = writer
                .conn()
                .prepare(
                    "SELECT name FROM sqlite_master WHERE type = ?1 AND name NOT LIKE 'sqlite_%'",
                )
                .unwrap_or_else(|e| panic!("{e}"));
            stmt.query_map([kind], |row| row.get(0))
                .unwrap_or_else(|e| panic!("{e}"))
                .filter_map(Result::ok)
                .collect()
        };
        let tables = names("table");
        for expected in [
            "meta",
            "process_identity",
            "system_sample",
            "process_sample",
            "system_rollup_1m",
            "system_rollup_1h",
            "process_rollup_1m",
            "process_rollup_1h",
            "login_item_snapshot",
            "disk_usage_snapshot",
            "power_event",
        ] {
            assert!(tables.contains(&expected.to_string()), "missing {expected}");
        }
        let indexes = names("index");
        for expected in [
            "idx_process_sample_identity_ts",
            "idx_process_rollup_1m_identity",
            "idx_process_rollup_1h_identity",
            "idx_login_item_snapshot_ts",
            "idx_disk_usage_snapshot_ts",
            "idx_power_event_ts",
        ] {
            assert!(
                indexes.contains(&expected.to_string()),
                "missing {expected}"
            );
        }
        let (mode, sync): (String, i64) = (
            writer
                .conn()
                .pragma_query_value(None, "journal_mode", |r| r.get(0))
                .unwrap_or_default(),
            writer
                .conn()
                .pragma_query_value(None, "synchronous", |r| r.get(0))
                .unwrap_or_default(),
        );
        assert_eq!((mode.as_str(), sync), ("wal", 1));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_reader_can_query_while_ten_thousand_rows_are_written() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let path = dir.path().join("metrics.db");
        let handle = spawn_writer(path.clone());
        handle.flush().await.unwrap_or_else(|e| panic!("{e}"));

        let reader_path = path.clone();
        let reader = tokio::task::spawn_blocking(move || -> StoreResult<u32> {
            let conn = db::open_read_only(&reader_path)?;
            let mut queries = 0;
            for _ in 0..200 {
                let _: i64 =
                    conn.query_row("SELECT COUNT(*) FROM process_sample", [], |r| r.get(0))?;
                queries += 1;
                std::thread::yield_now();
            }
            Ok(queries)
        });

        // 20 process rows + 1 system row per tick; 500 ticks = 10_000 process rows.
        for n in 0..500 {
            handle.submit_batch(batch(1_000 + n * 5000));
        }
        handle.flush().await.unwrap_or_else(|e| panic!("{e}"));

        assert_eq!(
            reader.await.unwrap_or_else(|e| panic!("{e}")).ok(),
            Some(200)
        );
        let conn = db::open_read_only(&path).unwrap_or_else(|e| panic!("{e}"));
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM process_sample", [], |r| r.get(0))
            .unwrap_or_default();
        assert_eq!(rows, 10_000);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_read_only_connection_cannot_modify_data() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let path = dir.path().join("metrics.db");
        let handle = spawn_writer(path.clone());
        handle.flush().await.unwrap_or_else(|e| panic!("{e}"));
        let conn = db::open_read_only(&path).unwrap_or_else(|e| panic!("{e}"));
        assert!(
            conn.execute("DELETE FROM power_event", []).is_err(),
            "read-only connection must reject writes"
        );
    }

    #[test]
    fn login_items_keep_their_first_seen_across_snapshots() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let mut writer =
            Writer::open(&dir.path().join("metrics.db")).unwrap_or_else(|e| panic!("{e}"));
        let item = |label: &str| LoginItem {
            label: label.into(),
            path: format!("/x/{label}.plist"),
            kind: crate::store::types::LoginItemKind::UserAgent,
            enabled: true,
        };
        let _ = writer.write_login_items(100, &[item("old")]);
        let _ = writer.write_login_items(200, &[item("old"), item("new")]);
        let first_seen = |label: &str| -> i64 {
            writer
                .conn()
                .query_row(
                    "SELECT first_seen FROM login_item_snapshot WHERE label = ?1 ORDER BY ts DESC LIMIT 1",
                    [label],
                    |r| r.get(0),
                )
                .unwrap_or_default()
        };
        assert_eq!((first_seen("old"), first_seen("new")), (100, 200));
    }
}
