import type { OpenOptions, SqlDriver } from "./driver.ts";

/** Opens SQLite with the driver of the runtime we are executing in. */
export async function openDatabase(path: string, options: OpenOptions = {}): Promise<SqlDriver> {
  if ("Bun" in globalThis) {
    const { openBunDatabase } = await import("./bun-driver.ts");
    return openBunDatabase(path, options);
  }
  const { openNodeDatabase } = await import("./node-driver.ts");
  return openNodeDatabase(path, options);
}
