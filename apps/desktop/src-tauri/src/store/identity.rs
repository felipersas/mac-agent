//! Stable process identity: samples reference an identity row, never a PID.

use std::collections::HashMap;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

use super::{OTHER_NAME, StoreResult};

/// What the collector knows about a process; `(exe_path, name)` is the key.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct IdentityKey {
    pub exe_path: String,
    pub name: String,
    pub app_group: Option<String>,
}

impl IdentityKey {
    pub fn other() -> Self {
        Self {
            exe_path: String::new(),
            name: OTHER_NAME.to_string(),
            app_group: None,
        }
    }
}

/// Name of the outermost `.app` bundle containing the executable. Helpers live
/// nested inside their parent bundle, so the outermost one is the owning app.
pub fn app_group_from_path(exe_path: &str) -> Option<String> {
    let path = Path::new(exe_path);
    let bundle = path.ancestors().filter(|p| is_app_bundle(p)).last()?;
    Some(bundle.file_stem()?.to_string_lossy().into_owned())
}

fn is_app_bundle(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext == "app")
}

/// `CFBundleIdentifier` of the outermost bundle, when readable.
pub fn bundle_id_from_path(exe_path: &str) -> Option<String> {
    let path = Path::new(exe_path);
    let bundle = path.ancestors().filter(|p| is_app_bundle(p)).last()?;
    let info = plist::Value::from_file(bundle.join("Contents/Info.plist")).ok()?;
    info.as_dictionary()?
        .get("CFBundleIdentifier")?
        .as_string()
        .map(str::to_owned)
}

/// Resolves identity ids, inserting rows on first sight. Owned by the writer.
#[derive(Default)]
pub struct IdentityCache {
    ids: HashMap<(String, String), i64>,
}

impl IdentityCache {
    pub fn resolve(&mut self, conn: &Connection, key: &IdentityKey) -> StoreResult<i64> {
        let cache_key = (key.exe_path.clone(), key.name.clone());
        if let Some(id) = self.ids.get(&cache_key) {
            return Ok(*id);
        }
        let id = upsert(conn, key)?;
        self.ids.insert(cache_key, id);
        Ok(id)
    }

    pub fn clear(&mut self) {
        self.ids.clear();
    }
}

/// Inserts the identity or fills in an `app_group` that was unknown before.
pub fn upsert(conn: &Connection, key: &IdentityKey) -> StoreResult<i64> {
    let existing: Option<i64> = conn
        .query_row(
            "SELECT id FROM process_identity WHERE exe_path = ?1 AND name = ?2",
            params![key.exe_path, key.name],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(id) = existing {
        if key.app_group.is_some() {
            conn.execute(
                "UPDATE process_identity SET app_group = ?1 WHERE id = ?2 AND app_group IS NULL",
                params![key.app_group, id],
            )?;
        }
        return Ok(id);
    }
    let bundle_id = bundle_id_from_path(&key.exe_path);
    conn.execute(
        "INSERT INTO process_identity(exe_path, name, bundle_id, app_group) VALUES (?1, ?2, ?3, ?4)",
        params![key.exe_path, key.name, bundle_id, key.app_group],
    )?;
    Ok(conn.last_insert_rowid())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::migrations;

    #[test]
    fn app_bundle_executable_maps_to_the_bundle_name() {
        assert_eq!(
            app_group_from_path("/Applications/Slack.app/Contents/MacOS/Slack"),
            Some("Slack".to_string())
        );
    }

    #[test]
    fn nested_helpers_map_to_the_outermost_bundle() {
        let helper = "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/1/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)";
        assert_eq!(
            app_group_from_path(helper),
            Some("Google Chrome".to_string())
        );
    }

    #[test]
    fn bare_binaries_have_no_group() {
        assert_eq!(app_group_from_path("/usr/libexec/trustd"), None);
        assert_eq!(app_group_from_path(""), None);
    }

    #[test]
    fn bundle_id_is_read_from_info_plist() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        let contents = dir.path().join("Demo.app/Contents");
        std::fs::create_dir_all(contents.join("MacOS")).unwrap_or_else(|e| panic!("{e}"));
        std::fs::write(
            contents.join("Info.plist"),
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.demo</string></dict></plist>"#,
        )
        .unwrap_or_else(|e| panic!("{e}"));
        let exe = contents.join("MacOS/Demo");
        assert_eq!(
            bundle_id_from_path(&exe.to_string_lossy()),
            Some("com.example.demo".to_string())
        );
    }

    #[test]
    fn upsert_is_stable_across_calls_and_fills_missing_group() {
        let mut conn = Connection::open_in_memory().unwrap_or_else(|e| panic!("{e}"));
        migrations::migrate(&mut conn).unwrap_or_else(|e| panic!("{e}"));
        let mut key = IdentityKey {
            exe_path: "/usr/libexec/helper".into(),
            name: "helper".into(),
            app_group: None,
        };
        let first = upsert(&conn, &key).unwrap_or_else(|e| panic!("{e}"));
        key.app_group = Some("Parent".into());
        let second = upsert(&conn, &key).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(first, second);
        let group: Option<String> = conn
            .query_row("SELECT app_group FROM process_identity", [], |r| r.get(0))
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(group, Some("Parent".to_string()));
    }
}
