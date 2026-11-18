/**
 * The smallest SQLite surface the sidecar needs. Two adapters implement it:
 * `node:sqlite` (development and tests) and `bun:sqlite` (the compiled
 * binary), because native addons cannot ship in it (ADR 0003). A shared
 * contract suite keeps them behaving the same.
 */

export type SqlValue = string | number | bigint | Uint8Array | null;
export type SqlRow = Record<string, SqlValue>;

export interface SqlStatement {
  run(...params: SqlValue[]): void;
  get(...params: SqlValue[]): SqlRow | undefined;
  all(...params: SqlValue[]): SqlRow[];
}

export interface SqlDriver {
  exec(sql: string): void;
  /** Statements are cached per SQL text. */
  prepare(sql: string): SqlStatement;
  /** Runs `work` atomically; a throw rolls everything back. */
  transaction<T>(work: () => T): T;
  close(): void;
}

export interface OpenOptions {
  readonly readOnly?: boolean;
}

/** Shared behavior on top of a raw connection. */
export function createDriver(raw: {
  exec(sql: string): void;
  prepare(sql: string): SqlStatement;
  close(): void;
}): SqlDriver {
  const cache = new Map<string, SqlStatement>();
  let depth = 0;
  return {
    exec: (sql) => raw.exec(sql),
    prepare(sql) {
      let statement = cache.get(sql);
      if (statement === undefined) {
        statement = raw.prepare(sql);
        cache.set(sql, statement);
      }
      return statement;
    },
    transaction(work) {
      if (depth > 0) {
        return work();
      }
      raw.exec("BEGIN IMMEDIATE");
      depth += 1;
      try {
        const result = work();
        raw.exec("COMMIT");
        return result;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      } finally {
        depth -= 1;
      }
    },
    close() {
      cache.clear();
      raw.close();
    },
  };
}
