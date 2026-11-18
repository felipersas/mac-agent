import type { Fact, Report } from "@mac-agent/shared";
import { describe, expect, it } from "vitest";
import { createFakeMetrics } from "../src/adapters/fakes/fake-metrics.ts";
import { createFakeClock } from "../src/adapters/fakes/fake-ports.ts";
import { buildHistory } from "../src/adapters/fakes/history.ts";
import { createScriptedModelPort, type ScriptStep } from "../src/adapters/fakes/scripted-model.ts";
import { silentLogger } from "../src/adapters/file-logger.ts";
import { openNodeDatabase } from "../src/adapters/sql/node-driver.ts";
import { createSqliteReportStore } from "../src/adapters/sqlite-report-store.ts";
import { AgentError } from "../src/domain/errors.ts";
import { collectFacts, previousRange } from "../src/domain/reports/facts.ts";
import {
  checkNarrative,
  formatFact,
  renderNarrative,
  stripOffending,
} from "../src/domain/reports/narrative.ts";
import { createReportScheduler, nextOccurrence } from "../src/domain/reports/schedule.ts";
import { DAY_MS, HOUR_MS } from "../src/domain/resolution.ts";
import { createReportGraph, generateReport as runReport } from "../src/graphs/report/graph.ts";
import type { ModelPort } from "../src/ports/index.ts";
import { GB, NOW, SCENARIO, TZ } from "./scenario.ts";

const metrics = createFakeMetrics(buildHistory(SCENARIO));
const DAY = { fromMs: NOW - DAY_MS, toMs: NOW };
const fact = (facts: readonly Fact[], id: string) => facts.find((item) => item.id === id);

const generateReport = (
  deps: Parameters<typeof createReportGraph>[0],
  range: { fromMs: number; toMs: number },
  kind: "manual" | "weekly",
) => runReport(createReportGraph(deps), range, kind);

const deps = (script: readonly ScriptStep[], models?: ModelPort) => ({
  metrics,
  anomalies: { list: () => [] },
  models: models ?? createScriptedModelPort(script),
  clock: createFakeClock(NOW, TZ),
});

describe("collectFacts", () => {
  const facts = collectFacts(metrics, DAY, [
    {
      id: "a1",
      kind: "sustainedCpu",
      subject: "rustc",
      severity: "warning",
      summary: "rustc has averaged 250% of a core for 10 minutes.",
      detail: {},
      startedAt: NOW - HOUR_MS,
      lastSeenAt: NOW,
      endedAt: null,
      dismissed: false,
    },
  ]);

  it("computes headline figures from recorded history", () => {
    // 20 minutes of rustc on four cores inside 16 waking hours, over 8 cores.
    expect(fact(facts, "cpu_peak")?.value).toBeCloseTo((35 + 400) / 8, 5);
    expect(fact(facts, "cpu_avg")?.unit).toBe("percent");
    expect(fact(facts, "mem_peak")?.value).toBeCloseTo(7 * GB, -3);
    expect(fact(facts, "top_cpu_1_name")?.value).toBe("Google Chrome");
    expect(fact(facts, "top_cpu_1")?.value).toBeCloseTo(30, 0);
    expect(fact(facts, "asleep")?.value).toBe(8 * HOUR_MS);
    expect(fact(facts, "anomalies")?.value).toBe(1);
    expect(fact(facts, "anomaly_1")?.value).toContain("rustc");
  });

  it("compares each headline figure with the previous period", () => {
    expect(previousRange(DAY)).toEqual({ fromMs: NOW - 2 * DAY_MS, toMs: NOW - DAY_MS });
    // The compiler ran in this period and not the one before: the peak went up.
    expect(fact(facts, "cpu_peak")?.delta).toBeGreaterThan(40);
    // Chrome is steady across both.
    expect(fact(facts, "top_cpu_1")?.delta).toBeCloseTo(0, 5);
    expect(fact(facts, "top_cpu_1_name")?.delta).toBeNull();
  });

  it("leaves out what was not recorded instead of reporting zero", () => {
    const empty = collectFacts(metrics, { fromMs: 1000, toMs: 2000 }, []);
    expect(empty.map((item) => item.id)).toEqual(["asleep", "anomalies"]);
  });
});

describe("narrative rules", () => {
  const facts: Fact[] = [
    { id: "cpu_avg", label: "Average CPU", value: 4.26, unit: "percent", delta: 1 },
    { id: "mem_peak", label: "Peak memory", value: 1_610_612_736, unit: "bytes", delta: null },
    { id: "top", label: "Top app", value: "Google Chrome", unit: "text", delta: null },
    { id: "asleep", label: "Asleep", value: 8.5 * HOUR_MS, unit: "duration", delta: null },
  ];

  it("formats facts by unit", () => {
    expect(facts.map(formatFact)).toEqual(["4.3%", "1.5 GB", "Google Chrome", "8 h 30 min"]);
  });

  it("accepts placeholders and harmless digits, and renders real values", () => {
    const text =
      "CPU averaged {{fact:cpu_avg}}.\n\n1. {{fact:top}} was the top app, peaking at {{fact:mem_peak}}.";
    expect(checkNarrative(text, facts)).toEqual({ unknownFacts: [], rawNumbers: [] });
    expect(renderNarrative(text, facts)).toBe(
      "CPU averaged 4.3%.\n\n1. Google Chrome was the top app, peaking at 1.5 GB.",
    );
  });

  it("rejects figures written directly and placeholders for unknown facts", () => {
    const text =
      "CPU averaged {{fact:cpu_avg}}. Memory hit 12 GB. Disk fell by {{fact:disk_drop}}.";
    const problems = checkNarrative(text, facts);
    expect(problems.rawNumbers).toEqual(["Memory hit 12 GB."]);
    expect(problems.unknownFacts).toEqual(["disk_drop"]);
    expect(stripOffending(text, facts)).toBe("CPU averaged {{fact:cpu_avg}}.");
  });
});

describe("generateReport", () => {
  const GOOD =
    "The machine averaged {{fact:cpu_avg}} CPU. {{fact:top_cpu_1_name}} was the busiest application.";

  it("writes a narrative whose every figure comes from a fact", async () => {
    const report = await generateReport(
      deps([{ text: GOOD, usage: { inputTokens: 500, outputTokens: 80 } }]),
      DAY,
      "manual",
    );
    expect(report.narrative).toMatch(
      /^The machine averaged \d+\.\d% CPU\. Google Chrome was the busiest application\.$/,
    );
    expect(report.writtenByModel).toBe(true);
    expect(report.usage).toMatchObject({ modelCalls: 1, inputTokens: 500, outputTokens: 80 });
    expect(report.title).toBe("Report: 2026-11-17 14:30 to 2026-11-18 14:30");
    expect(report.charts.map((chart) => [chart.metric, chart.application])).toEqual([
      ["cpu", null],
      ["memory", null],
      ["cpu", "Google Chrome"],
    ]);
    expect(report).toMatchObject({ fromMs: DAY.fromMs, toMs: DAY.toMs, kind: "manual" });
  });

  it("never shows the model the values, only ids and direction", async () => {
    const models = createScriptedModelPort([{ text: GOOD }]);
    await generateReport(deps([], models), DAY, "manual");
    const sent = String(models.model.calls[0]?.messages[1]?.content);
    expect(sent).toContain("{{fact:cpu_peak}}: Highest CPU of the whole machine (up)");
    expect(sent).not.toMatch(/\d{2,}/);
  });

  it("asks for one correction when the draft states a number, then uses the fixed draft", async () => {
    const models = createScriptedModelPort([
      { text: "CPU averaged 12%, which is high." },
      { text: GOOD },
    ]);
    const report = await generateReport(deps([], models), DAY, "manual");
    expect(models.model.calls).toHaveLength(2);
    expect(String(models.model.calls[1]?.messages.at(-1)?.content)).toContain(
      "CPU averaged 12%, which is high.",
    );
    expect(report.narrative).not.toContain("12%");
    expect(report.usage.modelCalls).toBe(2);
  });

  it("strips sentences that still state a number after the correction", async () => {
    const bad = "The machine averaged {{fact:cpu_avg}} CPU. It peaked at 99%.";
    const report = await generateReport(deps([{ text: bad }, { text: bad }]), DAY, "manual");
    expect(report.narrative).toMatch(/^The machine averaged \d+\.\d% CPU\.$/);
  });

  it("produces a figures-only report, labelled as such, when no model is configured", async () => {
    const unconfigured: ModelPort = {
      get() {
        throw new AgentError("unconfigured", "No model provider is configured yet.");
      },
    };
    const report = await generateReport(deps([], unconfigured), DAY, "manual");
    expect(report.writtenByModel).toBe(false);
    expect(report.usage.modelCalls).toBe(0);
    expect(report.narrative).toContain("produced without a language model");
    expect(report.narrative).toMatch(/CPU averaged \d+\.\d% and peaked at \d+%/);
    expect(report.facts.length).toBeGreaterThan(8);
  });
});

describe("report store and schedule", () => {
  const sample = (id: string, createdAt: number): Report => ({
    id,
    title: `Report ${id}`,
    createdAt,
    fromMs: 1,
    toMs: 2,
    kind: "manual",
    facts: [],
    charts: [],
    narrative: "text",
    writtenByModel: false,
    usage: { inputTokens: 0, outputTokens: 0, costUsd: null, modelCalls: 0 },
  });

  it("saves, lists newest first, reads back and deletes", () => {
    const store = createSqliteReportStore(openNodeDatabase(":memory:"));
    store.save(sample("a", 10));
    store.save(sample("b", 20));
    expect(store.list().map((item) => item.id)).toEqual(["b", "a"]);
    expect(store.get("a")).toEqual(sample("a", 10));
    expect(store.delete("a")).toBe(true);
    expect(store.delete("a")).toBe(false);
    expect(store.get("a")).toBeNull();
  });

  it("finds the next Monday 09:00 in the user's time zone", () => {
    // NOW is Wednesday 14:30 in Sao Paulo (UTC-3).
    const next = nextOccurrence({ enabled: true, weekday: 1, hour: 9 }, NOW, TZ);
    expect(new Date(next).toISOString()).toBe("2026-11-23T12:00:00.000Z");
  });

  function scheduler() {
    const store = createSqliteReportStore(openNodeDatabase(":memory:"));
    const clock = createFakeClock(NOW, TZ);
    const ranges: { fromMs: number; toMs: number }[] = [];
    const scheduled = createReportScheduler({
      store,
      clock,
      logger: silentLogger,
      generate: async (range) => {
        ranges.push(range);
        return { ...sample(`r${ranges.length}`, clock.now()), kind: "weekly", ...range };
      },
    });
    return { store, clock, ranges, scheduled };
  }

  it("generates nothing while disabled", async () => {
    const { scheduled, clock, ranges, store } = scheduler();
    clock.advance(30 * DAY_MS);
    expect(await scheduled.tick()).toBeNull();
    expect(ranges).toEqual([]);
    expect(store.schedule().enabled).toBe(false);
  });

  it("generates the weekly report once when due, for the week that just ended", async () => {
    const { scheduled, clock, ranges, store } = scheduler();
    store.setSchedule({ enabled: true, weekday: 1, hour: 9 });
    await scheduled.tick();
    const due = store.nextRunAt() ?? 0;
    expect(await scheduled.tick()).toBeNull();
    clock.advance(due - NOW + 60_000);
    expect((await scheduled.tick())?.kind).toBe("weekly");
    expect(await scheduled.tick()).toBeNull();
    expect(ranges).toEqual([{ fromMs: due - 7 * DAY_MS, toMs: due }]);
    expect(store.list()).toHaveLength(1);
    expect(store.nextRunAt()).toBe(due + 7 * DAY_MS);
  });

  it("catches up a report missed while the app was closed, for the correct week", async () => {
    const { scheduled, clock, ranges, store } = scheduler();
    store.setSchedule({ enabled: true, weekday: 1, hour: 9 });
    await scheduled.tick();
    const due = store.nextRunAt() ?? 0;
    // Reopened three days late.
    clock.advance(due - NOW + 3 * DAY_MS);
    await scheduled.tick();
    expect(ranges).toEqual([{ fromMs: due - 7 * DAY_MS, toMs: due }]);
    expect(store.nextRunAt()).toBe(due + 7 * DAY_MS);
  });
});
