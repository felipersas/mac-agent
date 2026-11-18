import { describe, expect, it } from "vitest";
import { runEvents } from "../../../test/run-fixtures.ts";
import { currentStep, emptyRun, reduceRun } from "./run-view.ts";

const EVENTS = runEvents("run_1");
const replay = (count: number) => EVENTS.slice(0, count).reduce(reduceRun, emptyRun("run_1"));

describe("reduceRun", () => {
  it("shows the step in progress and tool calls as they occur", () => {
    const midTools = replay(9);
    expect(currentStep(midTools)).toBe("tools");
    expect(midTools.tools).toEqual([
      expect.objectContaining({ tool: "top_consumers", ok: null, evidenceId: null }),
    ]);
    const afterFirst = replay(10);
    expect(afterFirst.tools[0]).toMatchObject({ ok: true, evidenceId: "ev_1", durationMs: 4 });
  });

  it("replaces the draft when the model speaks again after tools", () => {
    expect(replay(5).draft).toBe("Let me check.");
    expect(replay(14).draft).toBe("");
    expect(replay(16).draft).toBe("**rustc** averaged 133% of one core [ev_1]");
  });

  it("ends with the answer, steps, tools and summed usage", () => {
    const done = replay(EVENTS.length);
    expect(done.status).toBe("finished");
    expect(currentStep(done)).toBeNull();
    expect(done.answer?.citations).toHaveLength(2);
    expect(done.steps.map((step) => step.name)).toEqual([
      "prepare",
      "agent",
      "tools",
      "agent",
      "finalize",
    ]);
    expect(done.steps.every((step) => step.durationMs !== null)).toBe(true);
    expect(done.tools.map((tool) => tool.ok)).toEqual([true, false]);
    expect(done).toMatchObject({ inputTokens: 400, outputTokens: 40, modelCalls: 2 });
    expect(done.costUsd).toBeCloseTo(0.004);
    expect(done.endedAt).toBeGreaterThan(done.startedAt ?? 0);
  });

  it("ignores events it has already applied", () => {
    const once = replay(16);
    const twice = EVENTS.slice(0, 16).reduce(reduceRun, once);
    expect(twice).toBe(once);
  });

  it("records failure, cancellation, a budget stop and unknown cost", () => {
    const base = replay(5);
    const at = (body: object) =>
      ({ ...body, runId: "run_1", seq: 6, ts: 9000 }) as (typeof EVENTS)[number];
    expect(
      reduceRun(base, at({ type: "run.failed", code: "auth", message: "Check the key." })),
    ).toMatchObject({
      status: "failed",
      failure: { code: "auth", message: "Check the key." },
    });
    expect(reduceRun(base, at({ type: "run.cancelled" }))).toMatchObject({
      status: "cancelled",
      draft: "Let me check.",
    });
    expect(
      reduceRun(base, at({ type: "run.finished", budgetExhausted: "toolCalls" })).budgetExhausted,
    ).toBe("toolCalls");
    const local = {
      type: "usage",
      modelCallId: "c",
      usage: { provider: "ollama", model: "q", inputTokens: 1, outputTokens: 1, costUsd: null },
    };
    expect(reduceRun(base, at(local)).costUsd).toBeNull();
  });
});
