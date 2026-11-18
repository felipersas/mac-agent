import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_VERSION, createScriptedModelPort } from "@mac-agent/agent/eval-kit";
import { describe, expect, it } from "vitest";
import { gradeRun } from "../src/graders.ts";
import { buildResult, type EvalResult, rowOf, toMarkdown } from "../src/report.ts";
import { chatGraph, runSuite } from "../src/runner.ts";
import { loadSuite } from "../src/scenario.ts";
import { SUITE_DIR } from "./helpers.ts";

/**
 * The CLI's pipeline without the process edges: load the suite, run it on
 * fakes with a scripted model, grade, aggregate, write the JSON and Markdown.
 */
describe("eval pipeline end to end", () => {
  it("runs the whole chat suite and writes a result that reads back", async () => {
    const scenarios = loadSuite(SUITE_DIR);
    const records = await runSuite({
      scenarios,
      graph: chatGraph,
      trials: 1,
      modelFor: () =>
        createScriptedModelPort([
          { text: "Acme Build is pinning the CPU from 14:00 to 16:00 on 2026-11-18." },
        ]),
    });
    const rows = records.map((record) =>
      rowOf(record, gradeRun(record.scenario, { answer: record.output.answer, apps: record.apps })),
    );
    const result = buildResult(
      {
        agentVersion: AGENT_VERSION,
        model: "scripted-1",
        mode: "replay",
        date: "2026-11-18",
        suite: "chat",
        trials: 1,
      },
      rows,
    );

    const dir = mkdtempSync(join(tmpdir(), "evals-e2e-"));
    writeFileSync(join(dir, "result.json"), JSON.stringify(result, null, 2));
    const back = JSON.parse(readFileSync(join(dir, "result.json"), "utf8")) as EvalResult;

    expect(back.aggregate.runs).toBe(10);
    expect(back.aggregate.errors).toBe(0);
    expect(back.scenarios).toHaveLength(10);
    // The scripted answer names Acme Build, so the one faulty scenario it fits passes.
    expect(back.scenarios.find((s) => s.scenario === "runaway-cpu-obvious")?.passRate).toBe(1);
    expect(toMarkdown(back)).toContain("- Mode: replay");
  });
});
