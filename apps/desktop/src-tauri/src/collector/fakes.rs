//! In-memory sources for tests. Each fake reads a shared cell the test can
//! change between ticks.

use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use super::sources::*;
use crate::store::types::{DiskEntry, LoginItem};

pub struct Fake<T>(pub Arc<Mutex<SourceResult<T>>>);

impl<T> Clone for Fake<T> {
    fn clone(&self) -> Self {
        Self(Arc::clone(&self.0))
    }
}

impl<T: Clone> Fake<T> {
    pub fn new(value: T) -> Self {
        Self(Arc::new(Mutex::new(Ok(value))))
    }

    pub fn set(&self, value: T) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Ok(value);
    }

    pub fn fail(&self, message: &str) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Err(SourceError(message.into()));
    }

    fn get(&self) -> SourceResult<T> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl SystemSource for Fake<SystemReading> {
    fn read(&mut self) -> SourceResult<SystemReading> {
        self.get()
    }
}

impl ProcessSource for Fake<Vec<ProcessReading>> {
    fn read(&mut self) -> SourceResult<Vec<ProcessReading>> {
        self.get()
    }
}

impl PowerSource for Fake<PowerReading> {
    fn read(&mut self) -> SourceResult<PowerReading> {
        self.get()
    }
}

impl EnergySource for Fake<HashMap<u32, f64>> {
    fn read(&mut self) -> SourceResult<HashMap<u32, f64>> {
        self.get()
    }
}

impl LoginItemSource for Fake<Vec<LoginItem>> {
    fn list(&self) -> SourceResult<Vec<LoginItem>> {
        self.get()
    }
}

impl DiskUsageSource for Fake<Vec<DiskEntry>> {
    fn scan(&self, _budget: Duration) -> SourceResult<Vec<DiskEntry>> {
        self.get()
    }
}

#[derive(Clone)]
pub struct FakeClock(Arc<AtomicI64>);

impl FakeClock {
    pub fn new(start_ms: i64) -> Self {
        Self(Arc::new(AtomicI64::new(start_ms)))
    }

    pub fn advance(&self, ms: i64) {
        self.0.fetch_add(ms, Ordering::SeqCst);
    }
}

impl Clock for FakeClock {
    fn now_ms(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

pub fn system_reading(cpu: f64) -> SystemReading {
    SystemReading {
        cpu_pct: cpu,
        mem_used: 8_000_000_000,
        mem_pressure: Some(0),
        swap_used: 0,
        load1: 1.5,
        disk_free: 100_000_000_000,
    }
}

pub fn process(pid: u32, name: &str, cpu: f64, mem: u64) -> ProcessReading {
    ProcessReading {
        pid,
        parent_pid: None,
        name: name.to_string(),
        exe_path: Some(format!("/usr/bin/{name}")),
        cpu_pct: cpu,
        mem_bytes: mem,
        threads: None,
    }
}
