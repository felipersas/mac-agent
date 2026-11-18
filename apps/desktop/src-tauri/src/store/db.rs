//! Opening connections: one read-write connection for the writer task and
//! read-only connections for everybody else.

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};

use super::StoreResult;
use super::migrations;

const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Opens (creating if needed) the database for writing and applies migrations.
pub fn open_read_write(path: &Path) -> StoreResult<Connection> {
    let mut conn = Connection::open(path)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    // auto_vacuum only takes effect before the first table exists, so it must
    // precede both WAL and the migrations.
    conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    migrations::migrate(&mut conn)?;
    Ok(conn)
}

/// Opens a connection that cannot modify the data. Safe to use while the
/// writer is active (WAL); keep transactions short so checkpoints can finish.
pub fn open_read_only(path: &Path) -> StoreResult<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    conn.pragma_update(None, "query_only", "ON")?;
    Ok(conn)
}

/// Total on-disk footprint: database plus its WAL and shared-memory files.
pub fn db_size_bytes(path: &Path) -> u64 {
    let with_suffix = |suffix: &str| {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        PathBuf::from(name)
    };
    [path.to_path_buf(), with_suffix("-wal"), with_suffix("-shm")]
        .iter()
        .filter_map(|file| std::fs::metadata(file).ok())
        .map(|meta| meta.len())
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::test_support::{process_row, system_row, temp_writer};
    use crate::store::types::WriteBatch;

    #[test]
    fn size_covers_the_database_and_its_wal() {
        let mut db = temp_writer();
        let before = db_size_bytes(&db.path());
        assert!(before > 0);
        for n in 0..200 {
            let batch = WriteBatch {
                ts: n * 5000,
                system: Some(system_row(1.0)),
                processes: vec![process_row("p", 1.0, 1)],
            };
            db.writer
                .write_batch(&batch)
                .unwrap_or_else(|e| panic!("{e}"));
        }
        let main_file = std::fs::metadata(db.path()).map(|m| m.len()).unwrap_or(0);
        let total = db_size_bytes(&db.path());
        assert!(total > before);
        assert!(total >= main_file, "WAL is counted on top of the main file");
    }

    #[test]
    fn a_missing_database_is_zero_bytes() {
        assert_eq!(db_size_bytes(Path::new("/nonexistent/metrics.db")), 0);
    }
}
