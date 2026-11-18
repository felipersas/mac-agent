//! Traits over everything the collector reads from the machine. Real
//! implementations talk to the OS; tests use the in-memory fakes.

use std::collections::HashMap;
use std::time::Duration;

use crate::store::types::{DiskEntry, LoginItem};

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct SourceError(pub String);

pub type SourceResult<T> = Result<T, SourceError>;

/// Wall-clock time in UTC epoch milliseconds. Wall time (not monotonic) is the
/// point: it keeps advancing while the Mac sleeps, which is how gaps show up.
pub trait Clock: Send + Sync {
    fn now_ms(&self) -> i64;
}

pub struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct SystemReading {
    /// Percent of the whole machine, 0..100.
    pub cpu_pct: f64,
    pub mem_used: u64,
    /// 0 normal, 1 warning, 2 critical; `None` if the kernel did not say.
    pub mem_pressure: Option<u8>,
    pub swap_used: u64,
    pub load1: f64,
    pub disk_free: u64,
}

pub trait SystemSource: Send {
    fn read(&mut self) -> SourceResult<SystemReading>;
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProcessReading {
    pub pid: u32,
    pub parent_pid: Option<u32>,
    pub name: String,
    pub exe_path: Option<String>,
    /// Percent of one core, so a busy multi-threaded process exceeds 100.
    pub cpu_pct: f64,
    pub mem_bytes: u64,
    pub threads: Option<u32>,
}

pub trait ProcessSource: Send {
    fn read(&mut self) -> SourceResult<Vec<ProcessReading>>;
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct PowerReading {
    /// `None` on a Mac without a battery.
    pub battery_pct: Option<f64>,
    pub on_ac: Option<bool>,
    /// 0 nominal, 1 fair, 2 serious, 3 critical.
    pub thermal_state: Option<u8>,
}

pub trait PowerSource: Send {
    fn read(&mut self) -> SourceResult<PowerReading>;
}

/// Energy impact score per PID, for the heaviest processes only.
pub trait EnergySource: Send {
    fn read(&mut self) -> SourceResult<HashMap<u32, f64>>;
}

pub trait LoginItemSource: Send + Sync {
    fn list(&self) -> SourceResult<Vec<LoginItem>>;
}

pub trait DiskUsageSource: Send + Sync {
    /// Sizes of the user's folders; must return within roughly `budget`.
    fn scan(&self, budget: Duration) -> SourceResult<Vec<DiskEntry>>;
}
