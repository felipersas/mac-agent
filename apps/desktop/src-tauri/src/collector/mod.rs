//! Samples system and per-process metrics into `metrics.db` through the store.
//!
//! All OS access sits behind the traits in `sources`; the real implementations
//! live in `system`, `power`, `energy`, `login_items` and `disk`.

pub mod disk;
pub mod energy;
pub mod failure_log;
#[cfg(test)]
pub mod fakes;
pub mod login_items;
pub mod power;
pub mod runner;
pub mod sampler;
pub mod schedule;
pub mod snapshots;
pub mod sources;
pub mod system;

pub use runner::{CollectorHandle, CollectorRunner, CollectorTimings, collector_channel};
pub use sampler::{Collector, CollectorConfig};
pub use sources::*;
