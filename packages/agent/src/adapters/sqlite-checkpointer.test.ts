import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { checkCheckpointer } from "./checkpointer-contract.ts";
import { openNodeDatabase } from "./sql/node-driver.ts";

it("persists graph state across connections on node:sqlite", async () => {
  const dir = mkdtempSync(join(tmpdir(), "checkpointer-"));
  const path = join(dir, "agent.db");
  try {
    await expect(
      checkCheckpointer(
        () => openNodeDatabase(path),
        () => openNodeDatabase(path),
      ),
    ).resolves.toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
