//! Hourly login-item and daily disk-usage snapshots. Each function reads its
//! source (blocking; call from a blocking task) and queues the rows.

use std::time::Duration;

use super::sources::{DiskUsageSource, LoginItemSource, SourceResult};
use crate::store::WriterHandle;

pub fn snapshot_login_items(
    source: &dyn LoginItemSource,
    ts: i64,
    writer: &WriterHandle,
) -> SourceResult<usize> {
    let items = source.list()?;
    let count = items.len();
    writer.submit("login item snapshot", move |w| {
        w.write_login_items(ts, &items)
    });
    Ok(count)
}

pub fn snapshot_disk_usage(
    source: &dyn DiskUsageSource,
    budget: Duration,
    ts: i64,
    writer: &WriterHandle,
) -> SourceResult<usize> {
    let entries = source.scan(budget)?;
    let count = entries.len();
    writer.submit("disk usage snapshot", move |w| {
        w.write_disk_usage(ts, &entries)
    });
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::fakes::Fake;
    use crate::store::types::{DiskEntry, LoginItem, LoginItemKind};
    use crate::store::{db, query, spawn_writer};

    fn item(label: &str) -> LoginItem {
        LoginItem {
            label: label.into(),
            path: format!("/Library/LaunchAgents/{label}.plist"),
            kind: LoginItemKind::SystemAgent,
            enabled: true,
        }
    }

    #[tokio::test]
    async fn a_new_login_item_is_flagged_new_in_the_next_snapshot() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let path = dir.path().join("metrics.db");
        let writer = spawn_writer(path.clone());
        let source = Fake::new(vec![item("com.old.agent")]);

        snapshot_login_items(&source, 1_000, &writer).unwrap_or_default();
        source.set(vec![item("com.old.agent"), item("com.new.agent")]);
        snapshot_login_items(&source, 2_000, &writer).unwrap_or_default();
        writer.flush().await.unwrap_or_else(|e| panic!("{e}"));

        let conn = db::open_read_only(&path).unwrap_or_else(|e| panic!("{e}"));
        let items = query::list_login_items(&conn).unwrap_or_default();
        let flags: Vec<(&str, bool)> = items.iter().map(|i| (i.label.as_str(), i.is_new)).collect();
        assert_eq!(
            flags,
            vec![("com.new.agent", true), ("com.old.agent", false)]
        );
    }

    #[tokio::test]
    async fn disk_snapshots_keep_denied_folders_as_no_access() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let path = dir.path().join("metrics.db");
        let writer = spawn_writer(path.clone());
        let source = Fake::new(vec![
            DiskEntry {
                path: "/Users/me/Movies".into(),
                bytes: Some(5_000),
            },
            DiskEntry {
                path: "/Users/me/Library/Mail".into(),
                bytes: None,
            },
        ]);
        snapshot_disk_usage(&source, Duration::from_secs(60), 3_000, &writer).unwrap_or_default();
        writer.flush().await.unwrap_or_else(|e| panic!("{e}"));

        let conn = db::open_read_only(&path).unwrap_or_else(|e| panic!("{e}"));
        let snapshot = query::latest_disk_usage(&conn).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(snapshot.ts, Some(3_000.0));
        assert_eq!(snapshot.entries.len(), 2);
        assert!(!snapshot.entries[0].no_access && snapshot.entries[0].bytes == Some(5_000.0));
        assert!(snapshot.entries[1].no_access);
    }

    #[tokio::test]
    async fn a_failing_source_queues_nothing() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let writer = spawn_writer(dir.path().join("metrics.db"));
        let source = Fake::new(Vec::<LoginItem>::new());
        source.fail("no access");
        assert!(snapshot_login_items(&source, 1, &writer).is_err());
    }
}
