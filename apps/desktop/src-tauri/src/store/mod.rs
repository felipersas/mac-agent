//! Owns `metrics.db`: schema, writer, rollups, retention and queries.

#[cfg(test)]
mod bench;
pub mod db;
pub mod identity;
pub mod migrations;
pub mod query;
pub mod rollup;
#[cfg(test)]
pub mod test_support;
pub mod types;
pub mod writer;

pub use db::{db_size_bytes, open_read_only};
pub use writer::{Writer, WriterHandle, spawn_writer, writer_channel};

/// Name of the synthetic identity that aggregates every insignificant process.
pub const OTHER_NAME: &str = "other";

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("database error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error("the writer task is not running")]
    WriterClosed,
    #[error("invalid request: {0}")]
    Invalid(String),
}

pub type StoreResult<T> = Result<T, StoreError>;

pub const MINUTE_MS: i64 = 60_000;
pub const HOUR_MS: i64 = 3_600_000;
pub const DAY_MS: i64 = 24 * HOUR_MS;
