import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createFileLogger } from "./file-logger.ts";

it("never writes a registered secret or a credential field", () => {
  const dir = mkdtempSync(join(tmpdir(), "logger-"));
  const path = join(dir, "logs", "agent.log");
  const key = "sk-ant-planted-0123456789abcdef";
  try {
    const logger = createFileLogger(path);
    logger.addSecret(key);
    logger.info("provider configured", { provider: "anthropic", apiKey: "other-key-value" });
    logger.error(`request failed with key ${key}`, { detail: { header: `Bearer ${key}` } });
    logger.warn("plain line", { runId: "run_1" });
    logger.flush();

    const log = readFileSync(path, "utf8");
    expect(log).not.toContain(key);
    expect(log).not.toContain("other-key-value");
    expect(log).toContain("[redacted]");
    const lines = log
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatchObject({ msg: "plain line", runId: "run_1" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
