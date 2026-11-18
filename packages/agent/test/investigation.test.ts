import type { Finding, Investigation, RunEvent } from "@mac-agent/shared";
import { describe, expect, it } from "vitest";
import { createFakeMetrics } from "../src/adapters/fakes/fake-metrics.ts";
import { createFakeClock, FAKE_IDENTITY } from "../src/adapters/fakes/fake-ports.ts";
import { buildHistory } from "../src/adapters/fakes/history.ts";
import { createScriptedModelPort, type ScriptStep } from "../src/adapters/fakes/scripted-model.ts";
import { silentLogger } from "../src/adapters/file-logger.ts";
import { openNodeDatabase } from "../src/adapters/sql/node-driver.ts";
import { createAgent } from "../src/agent.ts";
import { mergeFindings } from "../src/graphs/investigation/state.ts";
import { SCENARIO, TZ } from "./scenario.ts";

const QUESTION = "Why was my Mac slow yesterday at 3pm?";

async function investigate(script: readonly ScriptStep[], question = QUESTION) {
  const clock = createFakeClock(SCENARIO.now, TZ);
  const models = createScriptedModelPort(script);
  const agent = createAgent({
    db: openNodeDatabase(":memory:"),
    metrics: createFakeMetrics(buildHistory(SCENARIO)),
    clock,
    identity: FAKE_IDENTITY,
    logger: silentLogger,
    models: () => models,
    secret: () => undefined,
  });
  const thread = agent.store.createThread("Test");
  const run = agent.runs.start(thread.id, question, "investigate");
  await agent.runs.settled(run.id);
  const events = agent.store.eventsAfter(run.id, 0);
  const completed = events.find((event) => event.type === "investigation.completed");
  const investigation: Investigation | null =
    completed?.type === "investigation.completed" ? completed.investigation : null;
  return {
    agent,
    models,
    thread,
    run,
    events,
    investigation,
    types: events.map((event) => event.type),
  };
}

const plan = (...aspects: [string, string][]): ScriptStep => ({
  match: "plan_investigation",
  toolCalls: [
    {
      name: "plan_investigation",
      args: {
        focus: "Slowness yesterday around 15:00",
        aspects: aspects.map(([id, brief]) => ({ id, brief })),
      },
    },
  ],
});

/** A worker that calls one tool and then reports a finding citing it. */
function worker(
  aspect: string,
  tool: { name: string; args: Record<string, unknown> },
  claim: string,
  delayMs = 0,
): ScriptStep[] {
  const key = `Your aspect is ${aspect.toUpperCase() === "CPU" ? "CPU" : aspect[0]?.toUpperCase() + aspect.slice(1)}`;
  return [
    { match: key, toolCalls: [tool], delayMs },
    // The evidence id is whatever the tool result was labelled; cite them all.
    {
      match: key,
      toolCalls: [
        {
          name: "report_findings",
          args: { findings: [{ claim, evidenceIds: ["ev_1", "ev_2", "ev_3"], subject: "rustc" }] },
        },
      ],
    },
  ];
}

const TOP_CPU = { name: "top_consumers", args: { range: "yesterday 15:00-16:00", metric: "cpu" } };
const TOP_MEM = {
  name: "top_consumers",
  args: { range: "yesterday 15:00-16:00", metric: "memory" },
};
const BATTERY = { name: "battery_thermal_history", args: { range: "yesterday" } };

const conclude = (patch: object = {}): ScriptStep => ({
  match: "conclude",
  toolCalls: [
    {
      name: "conclude",
      args: {
        cause: "rustc",
        confidence: "high",
        summary: "rustc pinned four cores from 15:00 to 15:20 [ev_1].",
        ruledOut: [{ subject: "Google Chrome", reason: "Steady before and during the slowdown." }],
        unknowns: [],
        recommendations: [
          {
            title: "Limit build parallelism",
            why: "The build used every core.",
            expectedEffect: "The Mac stays responsive.",
            risk: "none",
          },
        ],
        followup: null,
        ...patch,
      },
    },
  ],
});

const branchOf = (event: RunEvent) => (event as { branch?: string }).branch;

describe("investigation graph", () => {
  it("plans, examines aspects in parallel branches and concludes with evidence", async () => {
    const { investigation, events, types, run, agent } = await investigate([
      plan(
        ["cpu", "Find what used the CPU yesterday 15:00-16:00"],
        ["memory", "Check memory yesterday 15:00-16:00"],
      ),
      ...worker("cpu", TOP_CPU, "rustc averaged 133% of a core in the hour."),
      ...worker("memory", TOP_MEM, "rustc used 3 GB during the slowdown."),
      conclude(),
    ]);
    expect(types[0]).toBe("run.started");
    expect(types.at(-1)).toBe("run.finished");
    expect(investigation?.plan.map((aspect) => aspect.id)).toEqual(["cpu", "memory"]);
    expect(investigation?.aspectStatus).toEqual({ cpu: "done", memory: "done" });
    expect(investigation?.findings.map((finding) => finding.aspect).sort()).toEqual([
      "cpu",
      "memory",
    ]);
    expect(investigation?.conclusion).toMatchObject({ cause: "rustc", confidence: "high" });
    expect(investigation?.conclusion.ruledOut[0]?.subject).toBe("Google Chrome");
    expect(investigation?.conclusion.recommendations).toHaveLength(1);
    expect(investigation?.rounds).toBe(1);

    // Each branch's events carry its aspect, so the trace can show lanes.
    const tools = events.filter((event) => event.type === "tool.result");
    expect(tools.map(branchOf).sort()).toEqual(["cpu", "memory"]);
    // Evidence ids are unique across branches.
    const ids = tools.map((event) => (event.type === "tool.result" ? event.evidenceId : ""));
    expect(new Set(ids).size).toBe(2);

    const answer = events.find((event) => event.type === "message.completed");
    expect(answer?.type === "message.completed" && answer.answer.citations).toEqual([
      { evidenceId: "ev_1", known: true },
    ]);
    // triage + 2 workers x 2 turns + synthesis.
    expect(agent.store.getRun(run.id)?.totals.modelCalls).toBe(6);
    expect(agent.store.getRun(run.id)?.mode).toBe("investigate");
  });

  it("runs the branches concurrently", async () => {
    const started = Date.now();
    const { investigation } = await investigate([
      plan(["cpu", "cpu"], ["memory", "memory"], ["energy", "energy"]),
      ...worker("cpu", TOP_CPU, "cpu finding", 300),
      ...worker("memory", TOP_MEM, "memory finding", 300),
      ...worker("energy", BATTERY, "energy finding", 300),
      conclude(),
    ]);
    // Three 300 ms branches in sequence would take 900 ms.
    expect(Date.now() - started).toBeLessThan(800);
    expect(Object.keys(investigation?.aspectStatus ?? {}).sort()).toEqual([
      "cpu",
      "energy",
      "memory",
    ]);
  });

  it("omits aspects the question does not need", async () => {
    const { investigation, models } = await investigate(
      [
        plan(["energy", "Battery drain today"], ["cpu", "CPU today"]),
        ...worker("energy", BATTERY, "On AC all day."),
        ...worker("cpu", TOP_CPU, "Nothing unusual."),
        conclude({ cause: null, confidence: "low" }),
      ],
      "Why is my battery draining?",
    );
    expect(investigation?.plan.map((aspect) => aspect.id)).toEqual(["energy", "cpu"]);
    // The planner is told to leave out unrelated aspects.
    expect(String(models.model.calls[0]?.messages[0]?.content)).toContain(
      "a battery question does not need the disk",
    );
  });

  it("carries on when one branch fails and says which aspect is missing", async () => {
    const { investigation, types } = await investigate([
      plan(["cpu", "cpu"], ["memory", "memory"]),
      ...worker("cpu", TOP_CPU, "rustc averaged 133% of a core."),
      { match: "Your aspect is Memory", error: new Error("503 overloaded") },
      conclude(),
    ]);
    expect(types.at(-1)).toBe("run.finished");
    expect(investigation?.aspectStatus).toEqual({ cpu: "done", memory: "failed" });
    expect(investigation?.findings).toHaveLength(1);
  });

  it("discards findings that cite no evidence of their own branch", async () => {
    const key = "Your aspect is CPU";
    const { investigation } = await investigate([
      plan(["cpu", "cpu"]),
      { match: key, toolCalls: [TOP_CPU] },
      {
        match: key,
        toolCalls: [
          {
            name: "report_findings",
            args: {
              findings: [
                {
                  claim: "rustc averaged 133% of a core.",
                  evidenceIds: ["ev_1"],
                  subject: "rustc",
                },
                { claim: "Chrome leaked 9 GB.", evidenceIds: [], subject: "Chrome" },
                { claim: "The disk is failing.", evidenceIds: ["ev_42"], subject: null },
              ],
            },
          },
        ],
      },
      conclude(),
    ]);
    expect(investigation?.findings.map((finding) => finding.claim)).toEqual([
      "rustc averaged 133% of a core.",
    ]);
  });

  it("says no cause was found, without a model call, when nothing was found", async () => {
    const key = "Your aspect is CPU";
    const { investigation, models } = await investigate([
      plan(["cpu", "cpu"]),
      { match: key, toolCalls: [{ name: "report_findings", args: { findings: [] } }] },
    ]);
    expect(investigation?.conclusion).toMatchObject({
      cause: null,
      confidence: "low",
      recommendations: [],
    });
    expect(investigation?.conclusion.summary).toMatch(/No cause was found/);
    expect(models.model.calls).toHaveLength(2);
  });

  it("examines one aspect more closely in a follow-up round, at most once", async () => {
    const followup = { id: "memory", brief: "Check whether rustc memory grew" };
    const { investigation, models } = await investigate([
      plan(["cpu", "cpu"]),
      ...worker("cpu", TOP_CPU, "rustc averaged 133% of a core."),
      conclude({ followup }),
      ...worker("memory", TOP_MEM, "rustc used 3 GB."),
      // Asks again; the second round is final, so it is ignored.
      conclude({ followup }),
    ]);
    expect(investigation?.rounds).toBe(2);
    expect(investigation?.findings.map((finding) => finding.aspect)).toEqual(["cpu", "memory"]);
    expect(investigation?.aspectStatus).toEqual({ cpu: "done", memory: "done" });
    const last = models.model.calls.at(-1)?.messages.at(-1)?.content;
    expect(String(last)).toContain("This is the final round");
  });

  it("asks once more when the structured output is invalid, then fails clearly", async () => {
    const bad: ScriptStep = { match: "plan_investigation", text: "I think CPU." };
    const recovered = await investigate([
      bad,
      plan(["cpu", "cpu"]),
      ...worker("cpu", TOP_CPU, "x"),
      conclude(),
    ]);
    expect(recovered.investigation?.plan).toHaveLength(1);
    const failed = await investigate([bad, bad]);
    expect(failed.events.at(-1)).toMatchObject({ type: "run.failed", code: "provider" });
  });

  it("redacts what branches send and restores it in the result", async () => {
    const { investigation, agent, run } = await investigate([
      plan(["startup", "List login items"]),
      { match: "Your aspect is Startup", toolCalls: [{ name: "login_items", args: {} }] },
      {
        match: "Your aspect is Startup",
        toolCalls: [
          {
            name: "report_findings",
            args: {
              findings: [
                {
                  claim: "A new agent lives in /Users/<user_1>/Library/LaunchAgents.",
                  evidenceIds: ["ev_1"],
                  subject: null,
                },
              ],
            },
          },
        ],
      },
      conclude({ summary: "A new login item was added under /Users/<user_1>/Library [ev_1]." }),
    ]);
    const sent = JSON.stringify(agent.store.modelCalls(run.id).map((call) => call.payload));
    expect(sent.toLowerCase()).not.toContain("/users/felipe");
    expect(investigation?.findings[0]?.claim).toContain("/Users/felipe/Library/LaunchAgents");
    expect(investigation?.conclusion.summary).toContain("/Users/felipe/Library");
  });

  it("leaves the conversation able to continue in chat, and is kept with the thread", async () => {
    const { agent, thread, models } = await investigate([
      plan(["cpu", "cpu"]),
      ...worker("cpu", TOP_CPU, "rustc averaged 133% of a core."),
      conclude(),
      { text: "It was a Rust build [ev_1]." },
    ]);
    const next = agent.runs.start(thread.id, "What is rustc?");
    await agent.runs.settled(next.id);
    const seen = models.model.calls.at(-1)?.messages.map((message) => message.getType());
    expect(seen).toEqual(["system", "human", "ai", "human"]);
    expect(agent.store.eventsAfter(next.id, 0).at(-1)?.type).toBe("run.finished");
  });
});

describe("mergeFindings", () => {
  const finding = (aspect: Finding["aspect"], claim: string): Finding => ({
    aspect,
    claim,
    evidenceIds: ["ev_1"],
    subject: null,
  });

  it("appends new findings and keeps one of each", () => {
    const first = [finding("cpu", "rustc was busy")];
    const merged = mergeFindings(first, [
      finding("cpu", "Rustc  was busy"),
      finding("memory", "rustc was busy"),
      finding("cpu", "node was idle"),
    ]);
    expect(merged.map((item) => `${item.aspect}:${item.claim}`)).toEqual([
      "cpu:rustc was busy",
      "memory:rustc was busy",
      "cpu:node was idle",
    ]);
    expect(first).toHaveLength(1);
  });
});
