import { createScriptedModelPort } from "@mac-agent/agent/eval-kit";
import { describe, expect, it } from "vitest";
import {
  chatGraph,
  type GraphResult,
  type GraphUnderTest,
  runSuite,
  usageOf,
} from "../src/runner.ts";
import { suiteScenario } from "./helpers.ts";

const TEXT = "Acme Build is pinning the CPU from 14:00 to 16:00 on 2026-11-18.";

describe("runSuite", () => {
  it("runs two scenarios three times each, in order", async () => {
    const scenarios = [suiteScenario("runaway-cpu-obvious"), suiteScenario("healthy-quiet")];
    const records = await runSuite({
      scenarios,
      graph: chatGraph,
      trials: 3,
      modelFor: () => createScriptedModelPort([{ text: TEXT }]),
    });
    expect(records.map((r) => `${r.scenario.id}#${r.trial}`)).toEqual([
      "runaway-cpu-obvious#1",
      "runaway-cpu-obvious#2",
      "runaway-cpu-obvious#3",
      "healthy-quiet#1",
      "healthy-quiet#2",
      "healthy-quiet#3",
    ]);
    for (const record of records) {
      expect(record.output.error).toBeUndefined();
      expect(record.output.answer?.text).toBe(TEXT);
      expect(record.output.usage.modelCalls).toBe(1);
      expect(record.apps).toContain("Google Chrome");
    }
  });

  it("records a failed run with its error and keeps going", async () => {
    const records = await runSuite({
      scenarios: [suiteScenario("runaway-cpu-obvious")],
      graph: chatGraph,
      trials: 3,
      modelFor: (_scenario, trial) =>
        trial === 2
          ? createScriptedModelPort([{ error: new Error("provider down") }])
          : createScriptedModelPort([{ text: TEXT }]),
    });
    expect(records).toHaveLength(3);
    expect(records[1]?.output.error).toMatch(/provider down/);
    expect(records[1]?.output.answer).toBeNull();
    expect(records[0]?.output.error).toBeUndefined();
  });

  it("catches a graph that throws instead of stopping the suite", async () => {
    const broken: GraphUnderTest = async () => {
      throw new Error("graph broke");
    };
    const records = await runSuite({
      scenarios: [suiteScenario("healthy-quiet")],
      graph: broken,
      trials: 2,
      modelFor: () => createScriptedModelPort([]),
    });
    expect(records.map((r) => r.output.error)).toEqual(["graph broke", "graph broke"]);
  });

  it("never runs more than four runs at once", async () => {
    let active = 0;
    let peak = 0;
    const slow: GraphUnderTest = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      const result: GraphResult = {
        answer: null,
        events: [],
        usage: usageOf([]),
        durationMs: 5,
      };
      return result;
    };
    const records = await runSuite({
      scenarios: [suiteScenario("healthy-quiet"), suiteScenario("disk-growth")],
      graph: slow,
      trials: 4,
      modelFor: () => createScriptedModelPort([]),
    });
    expect(records).toHaveLength(8);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });
});

describe("usageOf", () => {
  it("counts model calls, tool calls and tokens from the events", () => {
    const usage = usageOf([
      { type: "step.started", step: "agent" },
      { type: "tool.called", callId: "c1", tool: "top_consumers", input: {} },
      {
        type: "usage",
        modelCallId: "m1",
        usage: { provider: "p", model: "x", inputTokens: 100, outputTokens: 10, costUsd: 0.5 },
      },
      { type: "step.started", step: "agent" },
      {
        type: "usage",
        modelCallId: "m2",
        usage: { provider: "p", model: "x", inputTokens: 50, outputTokens: 5, costUsd: 0.25 },
      },
    ]);
    expect(usage).toEqual({
      modelCalls: 2,
      toolCalls: 1,
      inputTokens: 150,
      outputTokens: 15,
      costUsd: 0.75,
    });
  });

  it("has no known cost when any call has an unknown price", () => {
    const usage = usageOf([
      {
        type: "usage",
        modelCallId: "m1",
        usage: { provider: "p", model: "x", inputTokens: 1, outputTokens: 1, costUsd: null },
      },
    ]);
    expect(usage.costUsd).toBeNull();
  });
});
