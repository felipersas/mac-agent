import { beforeEach, describe, expect, it } from "vitest";
import type { RunStorePort } from "../ports/index.ts";
import { openNodeDatabase } from "./sql/node-driver.ts";
import { createSqliteRunStore, migrateAgentDb } from "./sqlite-run-store.ts";

let now = 1_000_000;
let store: RunStorePort;

beforeEach(() => {
  now = 1_000_000;
  store = createSqliteRunStore(openNodeDatabase(":memory:"), {
    now: () => now,
    timeZone: () => "UTC",
  });
});

const usage = (inputTokens: number, costUsd: number | null) => ({
  provider: "anthropic",
  model: "m",
  inputTokens,
  outputTokens: 10,
  costUsd,
});

describe("threads", () => {
  it("creates, lists by recency, renames and deletes", () => {
    const a = store.createThread("A");
    now += 10;
    const b = store.createThread("B");
    expect(store.listThreads().map((t) => t.title)).toEqual(["B", "A"]);
    now += 10;
    store.createRun(a.id, "hello");
    expect(store.listThreads().map((t) => t.title)).toEqual(["A", "B"]);
    expect(store.renameThread(b.id, "Renamed")?.title).toBe("Renamed");
    expect(store.renameThread("missing", "x")).toBeNull();
    expect(store.deleteThread(b.id)).toBe(true);
    expect(store.deleteThread(b.id)).toBe(false);
  });

  it("deleting a thread removes its runs, events, model calls and redaction map", () => {
    const thread = store.createThread("A");
    const run = store.createRun(thread.id, "hi");
    store.appendEvent(run.id, { type: "run.started", input: "hi" });
    store.recordModelCall({ runId: run.id, provider: "p", model: "m", payload: {} });
    store.addRedactionEntries(thread.id, [{ placeholder: "<user_1>", value: "ana" }]);
    store.deleteThread(thread.id);
    expect(store.getRun(run.id)).toBeNull();
    expect(store.eventsAfter(run.id, 0)).toEqual([]);
    expect(store.modelCalls(run.id)).toEqual([]);
    expect(store.redactionEntries(thread.id)).toEqual([]);
  });
});

describe("runs and events", () => {
  it("tracks the active run and its end", () => {
    const thread = store.createThread("A");
    const run = store.createRun(thread.id, "hi");
    expect(store.activeRun(thread.id)?.id).toBe(run.id);
    now += 500;
    store.finishRun(run.id, "finished");
    expect(store.activeRun(thread.id)).toBeNull();
    expect(store.getRun(run.id)).toMatchObject({ status: "finished", finishedAt: now });
  });

  it("numbers events and replays those after a sequence", () => {
    const run = store.createRun(store.createThread("A").id, "hi");
    const first = store.appendEvent(run.id, { type: "run.started", input: "hi" });
    store.appendEvent(run.id, { type: "message.delta", text: "a" });
    store.appendEvent(run.id, { type: "message.delta", text: "b" });
    expect(first.seq).toBe(1);
    expect(store.eventsAfter(run.id, 1).map((e) => [e.seq, e.type])).toEqual([
      [2, "message.delta"],
      [3, "message.delta"],
    ]);
  });

  it("fails runs a previous process left running", () => {
    const run = store.createRun(store.createThread("A").id, "hi");
    expect(store.failInterruptedRuns()).toBe(1);
    expect(store.getRun(run.id)?.status).toBe("failed");
    expect(store.eventsAfter(run.id, 0).at(-1)?.type).toBe("run.failed");
  });

  it("expires old payloads but keeps what a conversation needs", () => {
    const run = store.createRun(store.createThread("A").id, "hi");
    store.appendEvent(run.id, { type: "run.started", input: "hi" });
    store.appendEvent(run.id, { type: "message.delta", text: "a" });
    store.appendEvent(run.id, { type: "run.finished", budgetExhausted: null });
    store.recordModelCall({ runId: run.id, provider: "p", model: "m", payload: { secret: 1 } });
    store.expire(now + 1);
    expect(store.eventsAfter(run.id, 0).map((e) => e.type)).toEqual([
      "run.started",
      "run.finished",
    ]);
    expect(store.modelCalls(run.id)[0]?.payload).toBeNull();
  });
});

describe("usage", () => {
  it("stores payloads and sums tokens and cost per run, thread and day", () => {
    const threadA = store.createThread("A");
    const runA = store.createRun(threadA.id, "hi");
    const call = store.recordModelCall({
      runId: runA.id,
      provider: "p",
      model: "m",
      payload: { x: 1 },
    });
    store.recordUsage(call, usage(100, 0.01));
    store.recordUsage(
      store.recordModelCall({ runId: runA.id, provider: "p", model: "m", payload: {} }),
      usage(50, 0.02),
    );
    const runB = store.createRun(store.createThread("B").id, "yo");
    store.recordUsage(
      store.recordModelCall({ runId: runB.id, provider: "ollama", model: "l", payload: {} }),
      usage(7, null),
    );

    expect(store.modelCalls(runA.id)[0]).toMatchObject({
      payload: { x: 1 },
      usage: { inputTokens: 100 },
    });
    expect(store.getRun(runA.id)?.totals).toEqual({
      inputTokens: 150,
      outputTokens: 20,
      costUsd: 0.03,
      modelCalls: 2,
    });
    // A run with only unpriced calls has no cost rather than a zero cost.
    expect(store.getRun(runB.id)?.totals.costUsd).toBeNull();

    const report = store.usageReport({ fromMs: 0, toMs: now + 1 });
    expect(report.total).toMatchObject({ inputTokens: 157, modelCalls: 3 });
    expect(report.byDay).toHaveLength(1);
    expect(report.byThread.find((t) => t.threadId === threadA.id)?.inputTokens).toBe(150);
    expect(store.usageReport({ fromMs: now + 1, toMs: now + 2 }).total.modelCalls).toBe(0);
  });
});

describe("settings and redaction map", () => {
  it("round-trips provider settings and ignores duplicates in the map", () => {
    expect(store.getProviderSettings()).toBeNull();
    const settings = {
      provider: "ollama" as const,
      baseUrl: null,
      models: { fast: "a", reasoning: "b" },
    };
    store.setProviderSettings(settings);
    expect(store.getProviderSettings()).toEqual(settings);

    const thread = store.createThread("A");
    store.addRedactionEntries(thread.id, [{ placeholder: "<user_1>", value: "ana" }]);
    store.addRedactionEntries(thread.id, [
      { placeholder: "<user_1>", value: "other" },
      { placeholder: "<host_1>", value: "mac" },
    ]);
    expect(store.redactionEntries(thread.id)).toEqual([
      { placeholder: "<host_1>", value: "mac" },
      { placeholder: "<user_1>", value: "ana" },
    ]);
  });

  it("migrates once", () => {
    const db = openNodeDatabase(":memory:");
    migrateAgentDb(db);
    migrateAgentDb(db);
    expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(3);
  });
});
