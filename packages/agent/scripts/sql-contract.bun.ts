/** Runs the SQL driver contract under Bun: `bun scripts/sql-contract.bun.ts`. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCheckpointer } from "../src/adapters/checkpointer-contract.ts";
import { openBunDatabase } from "../src/adapters/sql/bun-driver.ts";
import { SQL_CONTRACT } from "../src/adapters/sql/contract.ts";

let failed = 0;
for (const [name, check] of Object.entries(SQL_CONTRACT)) {
  const db = openBunDatabase(":memory:");
  try {
    check(db);
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    db.close();
  }
}
const dir = mkdtempSync(join(tmpdir(), "checkpointer-"));
const path = join(dir, "agent.db");
try {
  await checkCheckpointer(
    () => openBunDatabase(path),
    () => openBunDatabase(path),
  );
  console.log("ok   checkpointer persists graph state across connections");
} catch (error) {
  failed += 1;
  console.error(`FAIL checkpointer: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed === 0 ? 0 : 1);
