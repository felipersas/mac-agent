import { describe, expect, it } from "vitest";
import { INVESTIGATION_BODIES, runEvents } from "../../../test/run-fixtures.ts";
import { branchesOf, currentStep, emptyRun, reduceRun } from "./run-view.ts";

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

describe("reduceRun: investigation", () => {
  const events = runEvents("run_2", INVESTIGATION_BODIES);
  const at = (count: number) => events.slice(0, count).reduce(reduceRun, emptyRun("run_2"));

  it("shows the plan as soon as triage produces it", () => {
    expect(at(3).plan.map((aspect) => aspect.id)).toEqual(["cpu", "memory"]);
  });

  it("keeps parallel branches apart, each with its own steps and tools", () => {
    const mid = at(13);
    expect(branchesOf(mid)).toEqual([null, "cpu", "memory"]);
    const lane = (branch: string) => mid.steps.filter((step) => step.branch === branch);
    // Both branches are in progress at the same time.
    expect(lane("cpu").some((step) => step.durationMs === null)).toBe(true);
    expect(lane("memory").some((step) => step.durationMs === null)).toBe(true);
    expect(mid.tools).toEqual([expect.objectContaining({ branch: "cpu", evidenceId: "ev_1" })]);
    // A step ending in one branch does not close the same step of another.
    expect(lane("memory").find((step) => step.name === "agent")?.durationMs).toBeNull();
    expect(lane("cpu").find((step) => step.name === "agent")?.durationMs).toBe(500);
  });

  it("ends with the stored investigation", () => {
    const done = at(events.length);
    expect(done.status).toBe("finished");
    expect(done.investigation?.conclusion.cause).toBe("rustc");
    expect(done.answer?.text).toContain("[ev_1]");
  });
});
