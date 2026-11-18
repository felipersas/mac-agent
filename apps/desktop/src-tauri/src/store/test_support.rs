//! Shared helpers for store and collector tests.

use std::path::PathBuf;

use super::Writer;
use super::identity::IdentityKey;
use super::types::{ProcessRow, SystemRow};

pub struct TempDb {
    pub dir: tempfile::TempDir,
    pub writer: Writer,
}

impl TempDb {
    pub fn path(&self) -> PathBuf {
        self.dir.path().join("metrics.db")
    }
}

pub fn temp_writer() -> TempDb {
    let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
    let writer = Writer::open(&dir.path().join("metrics.db")).unwrap_or_else(|e| panic!("{e}"));
    TempDb { dir, writer }
}

pub fn system_row(cpu: f64) -> SystemRow {
    SystemRow {
        cpu_pct: Some(cpu),
        mem_used: Some(8_000_000_000),
        mem_pressure: Some(0),
        swap_used: Some(0),
        load1: Some(1.0),
        disk_free: Some(100_000_000_000),
        battery_pct: None,
        on_ac: None,
        thermal_state: Some(0),
    }
}

pub fn process_row(name: &str, cpu: f64, mem: i64) -> ProcessRow {
    ProcessRow {
        identity: IdentityKey {
            exe_path: format!("/bin/{name}"),
            name: name.to_string(),
            app_group: None,
        },
        cpu_pct: cpu,
        mem_bytes: mem,
        energy: None,
        threads: None,
    }
}

pub fn count(writer: &Writer, table: &str) -> i64 {
    writer
        .conn()
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap_or(-1)
}
