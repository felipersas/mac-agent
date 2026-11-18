import { createScriptedModelPort } from "@mac-agent/agent/eval-kit";
import { describe, expect, it, vi } from "vitest";
import { chatGraph, runSuite } from "../src/runner.ts";
import { suiteScenario } from "./helpers.ts";

/*
 * The real adapters must never load during an eval. Each mock throws when its
 * module is imported, so this file fails if any of them enters the run's
 * module graph.
 */
const LOADED = "was loaded during an eval run; evals may use fake ports only";
vi.mock("../../agent/src/adapters/sqlite-metrics.ts", () => {
  throw new Error(`sqlite-metrics ${LOADED}`);
});
vi.mock("../../agent/src/adapters/macos-system.ts", () => {
  throw new Error(`macos-system ${LOADED}`);
});
vi.mock("../../agent/src/adapters/langchain-model.ts", () => {
  throw new Error(`langchain-model ${LOADED}`);
});

describe("isolation", () => {
  it("a suite run uses only fake ports", async () => {
    const records = await runSuite({
      scenarios: [suiteScenario("runaway-cpu-obvious")],
      graph: chatGraph,
      trials: 1,
      modelFor: () =>
        createScriptedModelPort([{ text: "Acme Build is the cause, 14:00 to 16:00." }]),
    });
    expect(records[0]?.output.error).toBeUndefined();
  });
});
