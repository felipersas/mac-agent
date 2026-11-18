import assert from "node:assert/strict";
import type { SqlDriver } from "./driver.ts";

/**
 * Behavior every SQLite driver must share. Uses only `node:assert`, so the
 * same checks run under Vitest (Node) and under Bun.
 */
export const SQL_CONTRACT: Record<string, (db: SqlDriver) => void> = {
  "reads back text, integers, reals, nulls and blobs"(db) {
    db.exec("CREATE TABLE t (a TEXT, b INTEGER, c REAL, d BLOB, e TEXT)");
    db.prepare("INSERT INTO t VALUES (?, ?, ?, ?, ?)").run(
      "x",
      42,
      1.5,
      new Uint8Array([1, 2, 3]),
      null,
    );
    const row = db.prepare("SELECT * FROM t").get();
    assert.equal(row?.a, "x");
    assert.equal(row?.b, 42);
    assert.equal(row?.c, 1.5);
    assert.deepEqual(Array.from(row?.d as Uint8Array), [1, 2, 3]);
    assert.equal(row?.e, null);
  },

  "get returns undefined and all returns [] when nothing matches"(db) {
    db.exec("CREATE TABLE t (a TEXT)");
    assert.equal(db.prepare("SELECT * FROM t WHERE a = ?").get("nope"), undefined);
    assert.deepEqual(db.prepare("SELECT * FROM t").all(), []);
  },

  "all returns rows in order"(db) {
    db.exec("CREATE TABLE t (n INTEGER)");
    for (const n of [3, 1, 2]) {
      db.prepare("INSERT INTO t VALUES (?)").run(n);
    }
    const rows = db.prepare("SELECT n FROM t ORDER BY n").all();
    assert.deepEqual(
      rows.map((row) => row.n),
      [1, 2, 3],
    );
  },

  "a transaction commits together and returns its value"(db) {
    db.exec("CREATE TABLE t (n INTEGER)");
    const result = db.transaction(() => {
      db.prepare("INSERT INTO t VALUES (1)").run();
      db.prepare("INSERT INTO t VALUES (2)").run();
      return "done";
    });
    assert.equal(result, "done");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM t").get()?.c, 2);
  },

  "a failed transaction rolls back, nested ones included"(db) {
    db.exec("CREATE TABLE t (n INTEGER)");
    assert.throws(() =>
      db.transaction(() => {
        db.prepare("INSERT INTO t VALUES (1)").run();
        db.transaction(() => db.prepare("INSERT INTO t VALUES (2)").run());
        throw new Error("boom");
      }),
    );
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM t").get()?.c, 0);
  },

  "constraint violations throw"(db) {
    db.exec("CREATE TABLE t (n INTEGER PRIMARY KEY)");
    db.prepare("INSERT INTO t VALUES (1)").run();
    assert.throws(() => db.prepare("INSERT INTO t VALUES (1)").run());
  },
};
