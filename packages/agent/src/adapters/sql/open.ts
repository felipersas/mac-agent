import type { OpenOptions, SqlDriver } from "./driver.ts";

export type DatabaseOpener = (path: string, options?: OpenOptions) => SqlDriver;

/**
 * The SQLite opener of the runtime we are executing in. Each driver module is
 * imported only on its own runtime: `node:sqlite` does not exist under Bun,
 * nor `bun:sqlite` under Node.
 */
export async function loadDatabaseOpener(): Promise<DatabaseOpener> {
  if ("Bun" in globalThis) {
    return (await import("./bun-driver.ts")).openBunDatabase;
  }
  return (await import("./node-driver.ts")).openNodeDatabase;
}
