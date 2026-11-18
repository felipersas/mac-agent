//! Versioned, forward-only migrations. Each one runs in its own transaction, so
//! a failure leaves the previous schema and data untouched.

use rusqlite::Connection;

use super::StoreResult;

pub struct Migration {
    pub version: i64,
    pub sql: &'static str,
}

/// Timestamps are UTC epoch milliseconds. See `docs/metrics-schema.md`.
pub const MIGRATIONS: &[Migration] = &[Migration {
    version: 1,
    sql: include_str!("migrations/0001_init.sql"),
}];

pub fn migrate(conn: &mut Connection) -> StoreResult<()> {
    migrate_with(conn, MIGRATIONS)
}

pub fn migrate_with(conn: &mut Connection, migrations: &[Migration]) -> StoreResult<()> {
    let current: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    for migration in migrations.iter().filter(|m| m.version > current) {
        let tx = conn.transaction()?;
        tx.execute_batch(migration.sql)?;
        tx.pragma_update(None, "user_version", migration.version)?;
        // Mirrored in `meta` so that read-only consumers can see it without PRAGMAs.
        tx.execute(
            "INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?1)",
            [migration.version.to_string()],
        )?;
        tx.commit()?;
    }
    Ok(())
}

pub fn schema_version(conn: &Connection) -> StoreResult<i64> {
    Ok(conn.pragma_query_value(None, "user_version", |row| row.get(0))?)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;

    const SCHEMA_DOC: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../docs/metrics-schema.md"
    );

    fn open() -> Connection {
        Connection::open_in_memory().unwrap_or_else(|e| panic!("{e}"))
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap_or(-1)
    }

    #[test]
    fn migrations_are_applied_once_and_recorded() {
        let mut conn = open();
        migrate(&mut conn).unwrap_or_else(|e| panic!("{e}"));
        migrate(&mut conn).unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(schema_version(&conn).unwrap_or(-1), 1);
        let recorded: String = conn
            .query_row(
                "SELECT value FROM meta WHERE key = 'schema_version'",
                [],
                |r| r.get(0),
            )
            .unwrap_or_default();
        assert_eq!(recorded, "1");
    }

    #[test]
    fn an_upgrade_keeps_existing_history_queryable() {
        let mut conn = open();
        migrate(&mut conn).unwrap_or_else(|e| panic!("{e}"));
        conn.execute("INSERT INTO power_event(ts, kind) VALUES (42, 'start')", [])
            .unwrap_or_else(|e| panic!("{e}"));

        let next = [
            Migration {
                version: 1,
                sql: MIGRATIONS[0].sql,
            },
            Migration {
                version: 2,
                sql: "ALTER TABLE power_event ADD COLUMN note TEXT;",
            },
        ];
        migrate_with(&mut conn, &next).unwrap_or_else(|e| panic!("{e}"));

        assert_eq!(schema_version(&conn).unwrap_or(-1), 2);
        assert_eq!(
            count(&conn, "SELECT ts FROM power_event WHERE note IS NULL"),
            42
        );
    }

    #[test]
    fn a_failed_migration_leaves_the_previous_state_intact() {
        let mut conn = open();
        migrate(&mut conn).unwrap_or_else(|e| panic!("{e}"));
        conn.execute("INSERT INTO power_event(ts, kind) VALUES (7, 'start')", [])
            .unwrap_or_else(|e| panic!("{e}"));

        let broken = [
            Migration {
                version: 1,
                sql: MIGRATIONS[0].sql,
            },
            Migration {
                version: 2,
                // The first statement succeeds, the second fails: nothing may stick.
                sql: "ALTER TABLE power_event ADD COLUMN note TEXT; SELECT * FROM does_not_exist;",
            },
        ];
        assert!(migrate_with(&mut conn, &broken).is_err());

        assert_eq!(schema_version(&conn).unwrap_or(-1), 1);
        assert_eq!(count(&conn, "SELECT ts FROM power_event"), 7);
        assert!(
            conn.prepare("SELECT note FROM power_event").is_err(),
            "partial DDL was rolled back"
        );
    }

    /// Tables and columns documented in `docs/metrics-schema.md`, as
    /// `table -> [(column, type)]`.
    fn documented_schema() -> BTreeMap<String, Vec<(String, String)>> {
        let doc =
            std::fs::read_to_string(SCHEMA_DOC).unwrap_or_else(|e| panic!("{SCHEMA_DOC}: {e}"));
        let mut tables: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
        let mut current: Option<String> = None;
        for line in doc.lines() {
            if let Some(name) = line
                .strip_prefix("### `")
                .and_then(|rest| rest.strip_suffix('`'))
            {
                current = Some(name.to_string());
                tables.insert(name.to_string(), Vec::new());
            } else if line.starts_with("## ") {
                current = None;
            } else if let Some(table) = current.as_ref().and_then(|name| tables.get_mut(name)) {
                let cells: Vec<&str> = line.split('|').map(str::trim).collect();
                if cells.len() >= 4 && cells[1].starts_with('`') && cells[1].ends_with('`') {
                    let column = cells[1].trim_matches('`').to_string();
                    table.push((column, cells[2].to_string()));
                }
            }
        }
        tables
    }

    fn actual_schema(conn: &Connection) -> BTreeMap<String, Vec<(String, String)>> {
        let names: Vec<String> = conn
            .prepare(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
            )
            .and_then(|mut s| s.query_map([], |r| r.get(0))?.collect())
            .unwrap_or_default();
        names
            .into_iter()
            .map(|table| {
                let columns: Vec<(String, String)> = conn
                    .prepare(&format!("PRAGMA table_info({table})"))
                    .and_then(|mut s| s.query_map([], |r| Ok((r.get(1)?, r.get(2)?)))?.collect())
                    .unwrap_or_default();
                (table, columns)
            })
            .collect()
    }

    #[test]
    fn schema_doc_matches_migrations() {
        let mut conn = open();
        migrate(&mut conn).unwrap_or_else(|e| panic!("{e}"));
        let documented = documented_schema();
        let actual = actual_schema(&conn);

        assert_eq!(
            documented.keys().collect::<Vec<_>>(),
            actual.keys().collect::<Vec<_>>(),
            "tables differ between docs/metrics-schema.md and the migrations"
        );
        for (table, columns) in &actual {
            assert_eq!(
                documented.get(table),
                Some(columns),
                "columns of `{table}` differ (name, type, order) between the doc and the migrations"
            );
        }
    }
}
