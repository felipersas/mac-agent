import type { AddressInfo } from "node:net";
import { type ServerType, serve } from "@hono/node-server";
import {
  type Exchange,
  type RunDetail,
  type RunEvent,
  runEventSchema,
  type Thread,
  type UsageReport,
} from "@mac-agent/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeMetrics } from "../src/adapters/fakes/fake-metrics.ts";
import { createFakeClock, FAKE_IDENTITY } from "../src/adapters/fakes/fake-ports.ts";
import { buildHistory } from "../src/adapters/fakes/history.ts";
import { createScriptedModelPort, type ScriptStep } from "../src/adapters/fakes/scripted-model.ts";
import { silentLogger } from "../src/adapters/file-logger.ts";
import { openNodeDatabase } from "../src/adapters/sql/node-driver.ts";
import { createAgent } from "../src/agent.ts";
import { AgentError } from "../src/domain/errors.ts";
import type { ModelPort } from "../src/ports/index.ts";
import { createApp } from "../src/server/app.ts";
import { SCENARIO, TZ } from "./scenario.ts";

const TOKEN = "r".repeat(64);
let server: ServerType | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

/** The real HTTP app over fake ports and a scripted model. */
async function startApi(script: readonly ScriptStep[], models?: ModelPort) {
  const clock = createFakeClock(SCENARIO.now, TZ);
  const scripted = createScriptedModelPort(script);
  const agent = createAgent({
    db: openNodeDatabase(":memory:"),
    metrics: createFakeMetrics(buildHistory(SCENARIO)),
    clock,
    identity: FAKE_IDENTITY,
    logger: silentLogger,
    models: () => models ?? scripted,
    secret: () => undefined,
  });
  const app = createApp({
    token: TOKEN,
    allowedOrigins: [],
    version: "test",
    now: Date.now,
    startedAt: 0,
    agent,
  });
  const port = await new Promise<number>((resolve) => {
    server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, (info: AddressInfo) =>
      resolve(info.port),
    );
  });
  const base = `http://127.0.0.1:${port}`;
  const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

  async function api<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; data: T }> {
    const response = await fetch(base + path, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, data: (text === "" ? null : JSON.parse(text)) as T };
  }

  /** Reads a run's SSE stream to its end. */
  async function events(runId: string, lastEventId?: number): Promise<RunEvent[]> {
    const response = await fetch(`${base}/runs/${runId}/events`, {
      headers: {
        ...headers,
        ...(lastEventId === undefined ? {} : { "Last-Event-ID": String(lastEventId) }),
      },
    });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const received: RunEvent[] = [];
    for (const block of (await response.text()).split("\n\n")) {
      const data = block.split("\n").find((line) => line.startsWith("data: "));
      if (data !== undefined) {
        const event = runEventSchema.parse(JSON.parse(data.slice(6)));
        // The SSE id is the sequence number, which is what Last-Event-ID replays from.
        expect(block).toContain(`id: ${event.seq}`);
        received.push(event);
      }
    }
    return received;
  }

  async function newThread(): Promise<Thread> {
    return (await api<Thread>("POST", "/threads", {})).data;
  }
  async function startRun(threadId: string, input: string): Promise<string> {
    const { status, data } = await api<{ runId: string }>("POST", `/threads/${threadId}/runs`, {
      input,
    });
    expect(status).toBe(201);
    return data.runId;
  }
  return { api, events, newThread, startRun, agent, scripted, base };
}

const TOP = { name: "top_consumers", args: { range: "yesterday 15:00-16:00", metric: "cpu" } };
const HISTORY = {
  name: "process_history",
  args: { application: "rustc", metric: "cpu", range: "yesterday" },
};

describe("run api end to end", () => {
  it("streams the full event sequence of a run that calls two tools", async () => {
    const { newThread, startRun, events, api } = await startApi([
      { toolCalls: [TOP] },
      { toolCalls: [HISTORY] },
      { text: "rustc peaked at 400% [ev_2].", usage: { inputTokens: 900, outputTokens: 50 } },
    ]);
    const thread = await newThread();
    const runId = await startRun(thread.id, "Why was my Mac slow yesterday at 3pm?");
    const received = await events(runId);

    expect(received.map((event) => event.seq)).toEqual(received.map((_, index) => index + 1));
    const types = received.map((event) => event.type);
    expect(types[0]).toBe("run.started");
    expect(types.at(-1)).toBe("run.finished");
    // A call and a result for each tool, in order, before the end.
    expect(types.filter((type) => type.startsWith("tool."))).toEqual([
      "tool.called",
      "tool.result",
      "tool.called",
      "tool.result",
    ]);
    expect(types.indexOf("message.completed")).toBeLessThan(types.indexOf("run.finished"));

    const run = await api<RunDetail>("GET", `/runs/${runId}`);
    expect(run.data.status).toBe("finished");
    expect(run.data.totals).toMatchObject({ modelCalls: 3, inputTokens: 1100, outputTokens: 90 });
    expect(run.data.modelCalls).toHaveLength(3);
    expect(JSON.stringify(run.data.modelCalls[2]?.payload)).toContain("machine_data");

    // The conversation is titled from the first question.
    const threads = await api<Thread[]>("GET", "/threads");
    expect(threads.data[0]?.title).toBe("Why was my Mac slow yesterday at 3pm?");
    const history = await api<Exchange[]>("GET", `/threads/${thread.id}/exchanges`);
    expect(history.data).toHaveLength(1);
    expect(history.data[0]?.answer?.text).toBe("rustc peaked at 400% [ev_2].");
  });

  it("replays earlier events to a late subscriber, and only the rest after Last-Event-ID", async () => {
    const { newThread, startRun, events, agent } = await startApi([
      { toolCalls: [TOP] },
      { text: "Done [ev_1]." },
    ]);
    const runId = await startRun((await newThread()).id, "top?");
    await agent.runs.settled(runId);

    const all = await events(runId);
    expect(all[0]?.type).toBe("run.started");
    expect(all.at(-1)?.type).toBe("run.finished");
    const rest = await events(runId, 5);
    expect(rest.map((event) => event.seq)).toEqual(all.slice(5).map((event) => event.seq));
  });

  it("delivers stored events first and then live ones to a subscriber that joins mid-run", async () => {
    const { newThread, startRun, events } = await startApi([
      { toolCalls: [TOP] },
      { text: "Slow answer [ev_1].", delayMs: 300 },
    ]);
    const runId = await startRun((await newThread()).id, "top?");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const received = await events(runId);
    expect(received.map((event) => event.seq)).toEqual(received.map((_, index) => index + 1));
    expect(received.at(-1)?.type).toBe("run.finished");
  });

  it("rejects a second run on a thread with an active run", async () => {
    const { newThread, startRun, api, agent } = await startApi([
      { text: "one", delayMs: 300 },
      { text: "two" },
    ]);
    const thread = await newThread();
    const first = await startRun(thread.id, "first");
    const second = await api<{ error: string }>("POST", `/threads/${thread.id}/runs`, {
      input: "second",
    });
    expect(second.status).toBe(409);
    expect(second.data.error).toBe("run_active");
    await agent.runs.settled(first);
    await startRun(thread.id, "after the first ended");
  });

  it("cancels a run within two seconds and makes no further model calls", async () => {
    const { newThread, startRun, api, events, scripted } = await startApi([
      { toolCalls: [TOP] },
      { text: "never", delayMs: 10_000 },
      { text: "Still usable." },
    ]);
    const thread = await newThread();
    const runId = await startRun(thread.id, "why?");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const started = Date.now();
    expect(
      (await api<{ cancelled: boolean }>("POST", `/runs/${runId}/cancel`)).data.cancelled,
    ).toBe(true);
    const received = await events(runId);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(received.at(-1)?.type).toBe("run.cancelled");
    expect(scripted.model.calls).toHaveLength(2);
    expect((await api<RunDetail>("GET", `/runs/${runId}`)).data.status).toBe("cancelled");

    // The thread is not blocked.
    const next = await startRun(thread.id, "and now?");
    expect((await events(next)).at(-1)?.type).toBe("run.finished");
  });
});

describe("failures", () => {
  const failing = async (error: Error) => {
    const { newThread, startRun, events, api } = await startApi([
      { error },
      { text: "Recovered." },
    ]);
    const thread = await newThread();
    const received = await events(await startRun(thread.id, "why?"));
    const last = received.at(-1);
    return { last, thread, startRun, events, api };
  };

  it("points to provider settings when the key is rejected, and keeps the thread usable", async () => {
    const { last, thread, startRun, events } = await failing(
      Object.assign(new Error("invalid x-api-key"), { status: 401 }),
    );
    expect(last).toMatchObject({ type: "run.failed", code: "auth" });
    expect(last?.type === "run.failed" && last.message).toMatch(/Settings > Provider/);
    expect((await events(await startRun(thread.id, "again"))).at(-1)?.type).toBe("run.finished");
  });

  it("reports connectivity, rate limits and unexpected errors with readable reasons", async () => {
    expect((await failing(new TypeError("fetch failed"))).last).toMatchObject({ code: "network" });
    expect(
      (await failing(Object.assign(new Error("slow down"), { status: 429 }))).last,
    ).toMatchObject({
      code: "rateLimited",
    });
    expect((await failing(new Error("something odd"))).last).toMatchObject({ code: "internal" });
  });

  it("fails as unconfigured when no provider is set", async () => {
    const unconfigured: ModelPort = {
      get() {
        throw new AgentError(
          "unconfigured",
          "No model provider is configured yet. Open Settings > Provider to set one up.",
        );
      },
    };
    const { newThread, startRun, events, api } = await startApi([], unconfigured);
    const received = await events(await startRun((await newThread()).id, "hi"));
    expect(received.at(-1)).toMatchObject({ type: "run.failed", code: "unconfigured" });
    const status = await api<{ usable: boolean; reason: string }>("GET", "/provider");
    expect(status.data).toMatchObject({
      usable: false,
      reason: "No model provider is configured yet.",
    });
  });
});

describe("threads, usage and settings", () => {
  it("creates, renames and deletes conversations with everything they hold", async () => {
    const { api, newThread, startRun, agent } = await startApi([
      { toolCalls: [TOP] },
      { text: "Done [ev_1]." },
    ]);
    const thread = await newThread();
    expect(thread.title).toBe("New conversation");
    const renamed = await api<Thread>("PATCH", `/threads/${thread.id}`, { title: "Slow Tuesday" });
    expect(renamed.data.title).toBe("Slow Tuesday");
    const runId = await startRun(thread.id, "why?");
    await agent.runs.settled(runId);

    expect((await api("DELETE", `/threads/${thread.id}`)).status).toBe(204);
    expect((await api("GET", `/runs/${runId}`)).status).toBe(404);
    expect((await api("GET", `/threads/${thread.id}/exchanges`)).status).toBe(404);
    expect((await api<Thread[]>("GET", "/threads")).data).toEqual([]);
    expect(agent.store.eventsAfter(runId, 0)).toEqual([]);
    expect((await api("DELETE", `/threads/${thread.id}`)).status).toBe(404);
  });

  it("reports usage totals and validates requests", async () => {
    const { api, newThread, startRun, agent } = await startApi([
      { text: "Hi.", usage: { inputTokens: 40, outputTokens: 4 } },
    ]);
    const thread = await newThread();
    await agent.runs.settled(await startRun(thread.id, "hello"));
    const usage = await api<UsageReport>("GET", "/usage");
    expect(usage.data.total).toMatchObject({
      inputTokens: 40,
      outputTokens: 4,
      modelCalls: 1,
      costUsd: null,
    });
    expect(usage.data.byThread).toEqual([
      expect.objectContaining({ threadId: thread.id, inputTokens: 40 }),
    ]);

    expect((await api("POST", `/threads/${thread.id}/runs`, { input: "" })).status).toBe(400);
    expect((await api("POST", "/threads/nope/runs", { input: "x" })).status).toBe(404);
    expect((await api("GET", "/usage?from=5&to=1")).status).toBe(400);
  });

  it("stores provider settings without any key", async () => {
    const { api, agent } = await startApi([]);
    const settings = {
      provider: "ollama",
      baseUrl: null,
      models: { fast: "qwen3:8b", reasoning: "qwen3:14b" },
    };
    const saved = await api<{ usable: boolean }>("PUT", "/provider", settings);
    expect(saved.data).toMatchObject({ settings, usable: true });
    expect(agent.store.getProviderSettings()).toEqual(settings);
    expect(
      (await api("PUT", "/provider", { ...settings, apiKey: "sk-nope", provider: "x" })).status,
    ).toBe(400);
    const anthropic = await api<{ usable: boolean; reason: string }>("PUT", "/provider", {
      provider: "anthropic",
      baseUrl: null,
      models: { fast: "claude-haiku-5-5", reasoning: "claude-sonnet-5-5" },
    });
    expect(anthropic.data).toMatchObject({
      usable: false,
      reason: "No API key is stored for Anthropic.",
    });
  });
});

describe("anomalies", () => {
  it("detects without a model, lists, dismisses and mutes", async () => {
    const { api, agent } = await startApi([]);
    expect((await api<unknown[]>("GET", "/anomalies")).data).toEqual([]);
    // The scenario's history is healthy right now; open one by hand through the store.
    agent.anomalies.reconcile(
      [
        {
          kind: "sustainedCpu",
          subject: "rustc",
          severity: "warning",
          summary: "rustc is busy",
          detail: { averagePct: 250 },
        },
      ],
      SCENARIO.now,
    );
    agent.tick();
    const closed = await api<{ id: string; endedAt: number | null }[]>("GET", "/anomalies");
    // The detectors ran on the tick and found the condition gone.
    expect(closed.data).toHaveLength(1);
    expect(closed.data[0]?.endedAt).toBe(SCENARIO.now);
    expect((await api<unknown[]>("GET", "/anomalies?open=1")).data).toEqual([]);

    const id = closed.data[0]?.id ?? "";
    expect((await api<{ subject: string }>("GET", `/anomalies/${id}`)).data.subject).toBe("rustc");
    expect((await api("POST", `/anomalies/${id}/dismiss`)).status).toBe(204);
    expect((await api<unknown[]>("GET", "/anomalies")).data).toEqual([]);
    expect((await api<unknown[]>("GET", "/anomalies?dismissed=1")).data).toHaveLength(1);
    expect((await api("POST", "/anomalies/nope/dismiss")).status).toBe(404);

    const muted = await api<{ kinds: string[] }>("PUT", "/anomalies/muted", {
      kinds: ["newLoginItem"],
    });
    expect(muted.data.kinds).toEqual(["newLoginItem"]);
    expect((await api("PUT", "/anomalies/muted", { kinds: ["nonsense"] })).status).toBe(400);
  });

  it("lets the agent consult detected anomalies through a tool", async () => {
    const { newThread, startRun, events, agent } = await startApi([
      { toolCalls: [{ name: "list_anomalies", args: { range: "today" } }] },
      { text: "rustc held a core this afternoon [ev_1]." },
    ]);
    agent.anomalies.reconcile(
      [
        {
          kind: "sustainedCpu",
          subject: "rustc",
          severity: "warning",
          summary: "rustc is busy",
          detail: {},
        },
      ],
      SCENARIO.now - 3_600_000,
    );
    const received = await events(await startRun((await newThread()).id, "anything wrong today?"));
    const result = received.find((event) => event.type === "tool.result");
    expect(result?.type === "tool.result" && JSON.stringify(result.result)).toContain(
      '"subject":"rustc"',
    );
  });
});

describe("reports", () => {
  it("generates a report for exactly the requested range, lists it and deletes it", async () => {
    const { api } = await startApi([{ text: "CPU averaged {{fact:cpu_avg}}." }]);
    const range = { fromMs: SCENARIO.now - 86_400_000, toMs: SCENARIO.now };
    const created = await api<{ id: string; narrative: string; fromMs: number; toMs: number }>(
      "POST",
      "/reports",
      range,
    );
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject(range);
    expect(created.data.narrative).toMatch(/^CPU averaged \d/);
    expect((await api<{ id: string }[]>("GET", "/reports")).data.map((item) => item.id)).toEqual([
      created.data.id,
    ]);
    expect((await api<{ id: string }>("GET", `/reports/${created.data.id}`)).data.id).toBe(
      created.data.id,
    );
    expect((await api("DELETE", `/reports/${created.data.id}`)).status).toBe(204);
    expect((await api<unknown[]>("GET", "/reports")).data).toEqual([]);
    expect((await api("POST", "/reports", { fromMs: 5, toMs: 1 })).status).toBe(400);
  });

  it("keeps the weekly schedule off until the user turns it on", async () => {
    const { api } = await startApi([]);
    expect((await api<{ enabled: boolean }>("GET", "/reports/schedule")).data.enabled).toBe(false);
    const saved = await api<object>("PUT", "/reports/schedule", {
      enabled: true,
      weekday: 5,
      hour: 18,
    });
    expect(saved.data).toEqual({ enabled: true, weekday: 5, hour: 18 });
    expect(
      (await api("PUT", "/reports/schedule", { enabled: true, weekday: 9, hour: 1 })).status,
    ).toBe(400);
  });
});
