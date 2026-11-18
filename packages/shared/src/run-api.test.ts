import { describe, expect, it } from "vitest";
import { parseHostLine } from "./control.ts";
import {
  chartSpecSchema,
  isTerminalEvent,
  providerSettingsSchema,
  runEventSchema,
} from "./run-api.ts";

const envelope = { runId: "run_1", seq: 1, ts: 1 };

describe("run events", () => {
  it("accepts each kind of event", () => {
    const events = [
      { ...envelope, type: "run.started", input: "why was it slow?" },
      { ...envelope, type: "step.started", step: "agent" },
      { ...envelope, type: "tool.called", callId: "c1", tool: "top_consumers", input: {} },
      {
        ...envelope,
        type: "tool.result",
        callId: "c1",
        tool: "top_consumers",
        evidenceId: "ev_1",
        ok: true,
        result: { entries: [] },
        durationMs: 3,
      },
      { ...envelope, type: "message.delta", text: "Chrome" },
      { ...envelope, type: "run.finished", budgetExhausted: "toolCalls" },
      { ...envelope, type: "run.failed", code: "auth", message: "Check the API key." },
    ];
    for (const event of events) {
      expect(runEventSchema.safeParse(event).success, event.type).toBe(true);
    }
  });

  it("rejects unknown types, missing envelopes and bad steps", () => {
    expect(runEventSchema.safeParse({ ...envelope, type: "run.exploded" }).success).toBe(false);
    expect(runEventSchema.safeParse({ type: "run.cancelled" }).success).toBe(false);
    expect(runEventSchema.safeParse({ ...envelope, type: "step.started", step: "x" }).success).toBe(
      false,
    );
  });

  it("knows which events end a run", () => {
    expect(isTerminalEvent({ type: "run.cancelled" })).toBe(true);
    expect(isTerminalEvent({ type: "message.delta" })).toBe(false);
  });
});

describe("chart spec and provider settings", () => {
  it("carries what to draw, never values", () => {
    const spec = {
      id: "chart_1",
      title: "Chrome memory",
      metric: "memory",
      application: "Google Chrome",
      fromMs: 1000,
      toMs: 2000,
    };
    expect(chartSpecSchema.parse(spec)).toEqual(spec);
    expect(chartSpecSchema.safeParse({ ...spec, metric: "vibes" }).success).toBe(false);
    expect(chartSpecSchema.safeParse({ ...spec, points: [1, 2] }).data).not.toHaveProperty(
      "points",
    );
  });

  it("requires a model for both roles", () => {
    const settings = {
      provider: "anthropic",
      baseUrl: null,
      models: { fast: "a", reasoning: "b" },
    };
    expect(providerSettingsSchema.safeParse(settings).success).toBe(true);
    expect(
      providerSettingsSchema.safeParse({ ...settings, models: { fast: "a", reasoning: "" } })
        .success,
    ).toBe(false);
  });
});

describe("secrets control message", () => {
  it("parses provider keys", () => {
    const result = parseHostLine('{"type":"secrets","providers":{"anthropic":"k"}}');
    expect(result.ok && result.data.type === "secrets" && result.data.providers.anthropic).toBe(
      "k",
    );
  });
});
