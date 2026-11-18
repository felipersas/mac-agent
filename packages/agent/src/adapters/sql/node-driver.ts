import { createDriver, type OpenOptions, type SqlDriver, type SqlRow } from "./driver.ts";

export function openNodeDatabase(path: string, options: OpenOptions = {}): SqlDriver {
  // Resolved at call time, not imported: a static import would be bundled into
  // the Bun binary, where `node:sqlite` does not exist.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: options.readOnly === true });
  return createDriver({
    exec: (sql) => db.exec(sql),
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        run: (...params) => {
          statement.run(...params);
        },
        get: (...params) => statement.get(...params) as SqlRow | undefined,
        all: (...params) => statement.all(...params) as SqlRow[],
      };
    },
    close: () => db.close(),
  });
}
