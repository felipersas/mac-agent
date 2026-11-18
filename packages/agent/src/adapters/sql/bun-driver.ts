import { Database } from "bun:sqlite";
import { createDriver, type OpenOptions, type SqlDriver } from "./driver.ts";

export function openBunDatabase(path: string, options: OpenOptions = {}): SqlDriver {
  const db =
    options.readOnly === true
      ? new Database(path, { readonly: true })
      : new Database(path, { readwrite: true, create: true });
  return createDriver({
    exec: (sql) => db.exec(sql),
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        run: (...params) => {
          statement.run(...params);
        },
        // Bun returns null for "no row"; the contract says undefined.
        get: (...params) => statement.get(...params) ?? undefined,
        all: (...params) => statement.all(...params),
      };
    },
    close: () => db.close(),
  });
}
