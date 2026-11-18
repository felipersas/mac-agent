import { describe, expect, it } from "vitest";
import {
  aggregate,
  buildResult,
  compare,
  comparisonMarkdown,
  type RunMeta,
  type RunRow,
  scenarioSummaries,
  toMarkdown,
} from "../src/report.ts";

const base: RunRow = {
  scenario: "a",
  trial: 1,
  healthy: false,
  passed: true,
  culpritOk: true,
  windowOk: true,
  mustMentionOk: true,
  mustNotBlameOk: true,
  falseBlame: false,
  evidenceValid: true,
  uncitedNumbers: 0,
  modelCalls: 2,
  toolCalls: 3,
  inputTokens: 1000,
  outputTokens: 100,
  costUsd: 0.01,
  durationMs: 100,
  error: null,
};

/** Four hand-computed runs: two faulty, two healthy, one errored. */
const ROWS: RunRow[] = [
  base,
  {
    ...base,
    scenario: "a",
    trial: 2,
    culpritOk: false,
    windowOk: false,
    passed: false,
    falseBlame: true,
    evidenceValid: false,
    uncitedNumbers: 2,
    modelCalls: 4,
    toolCalls: 5,
    inputTokens: 2000,
    outputTokens: 200,
    costUsd: 0.03,
    durationMs: 300,
  },
  {
    ...base,
    scenario: "b",
    healthy: true,
    windowOk: null,
    evidenceValid: true,
    modelCalls: 1,
    toolCalls: 0,
    inputTokens: 500,
    outputTokens: 50,
    costUsd: 0.005,
    durationMs: 50,
  },
  {
    ...base,
    scenario: "b",
    trial: 2,
    healthy: true,
    culpritOk: false,
    falseBlame: true,
    passed: false,
    windowOk: null,
    evidenceValid: null,
    modelCalls: 0,
    toolCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    durationMs: 10,
    error: "boom",
  },
];

const META: RunMeta = {
  agentVersion: "0.0.0",
  model: "claude-haiku-5-5",
  mode: "replay",
  date: "2026-11-18",
  suite: "chat",
  trials: 2,
};

describe("aggregate", () => {
  it("matches the hand-computed fixture", () => {
    const a = aggregate(ROWS);
    expect(a.runs).toBe(4);
    expect(a.errors).toBe(1);
    expect(a.culpritAccuracy).toBe(0.5);
    expect(a.windowAccuracy).toBe(0.5);
    expect(a.falseBlameRate).toBe(0.5);
    expect(a.healthySpecificity).toBe(0.5);
    expect(a.evidenceValidityRate).toBeCloseTo(2 / 3);
    expect(a.meanUncitedNumbers).toBe(0.5);
    expect(a.meanModelCalls).toBe(1.75);
    expect(a.meanToolCalls).toBe(2);
    expect(a.meanTokens).toBe(962.5);
    expect(a.meanCostUsd).toBeCloseTo(0.01125);
    expect(a.totalTokens).toBe(3850);
    expect(a.totalCostUsd).toBeCloseTo(0.045);
    expect(a.p50DurationMs).toBe(50);
    expect(a.p95DurationMs).toBe(300);
  });

  it("gives null for rates with no runs to count", () => {
    const a = aggregate([
      { ...base, healthy: false, windowOk: null, evidenceValid: null, costUsd: null },
    ]);
    expect(a.healthySpecificity).toBeNull();
    expect(a.windowAccuracy).toBeNull();
    expect(a.evidenceValidityRate).toBeNull();
    expect(a.meanCostUsd).toBeNull();
    expect(a.totalCostUsd).toBeNull();
  });

  it("gives the pass rate of each scenario over its trials", () => {
    expect(scenarioSummaries(ROWS)).toEqual([
      { scenario: "a", healthy: false, trials: 2, passRate: 0.5 },
      { scenario: "b", healthy: true, trials: 2, passRate: 0.5 },
    ]);
  });
});

describe("toMarkdown", () => {
  it("states agent version, model, date and mode", () => {
    const markdown = toMarkdown(buildResult(META, ROWS));
    expect(markdown).toMatchInlineSnapshot(`
      "# Eval results: chat

      - Agent version: 0.0.0
      - Model: claude-haiku-5-5
      - Date: 2026-11-18
      - Mode: replay
      - Trials per scenario: 2
      - Runs: 4 (errors: 1)

      | Metric | Value |
      | --- | --- |
      | Culprit accuracy | 50.0% |
      | Window accuracy | 50.0% |
      | False-blame rate | 50.0% |
      | Healthy specificity | 50.0% |
      | Evidence validity | 66.7% |
      | Mean uncited numbers | 0.50 |
      | Mean model calls | 1.8 |
      | Mean tool calls | 2.0 |
      | Mean tokens | 963 |
      | Mean cost | $0.0112 |
      | Total tokens | 3850 |
      | Total cost | $0.0450 |
      | Duration p50 / p95 | 50 ms / 300 ms |

      | Scenario | Healthy | Trials | Pass rate |
      | --- | --- | --- | --- |
      | a | no | 2 | 50.0% |
      | b | yes | 2 | 50.0% |
      "
    `);
  });
});

describe("compare", () => {
  const before = buildResult(META, ROWS);
  const after = buildResult({ ...META, model: "claude-sonnet-5-5", mode: "live" }, [
    base,
    {
      ...base,
      scenario: "a",
      trial: 2,
      passed: true,
      culpritOk: true,
      windowOk: true,
      falseBlame: false,
      evidenceValid: true,
      uncitedNumbers: 0,
      costUsd: 0.02,
    },
    ROWS[2] as RunRow,
    {
      ...ROWS[3],
      culpritOk: true,
      falseBlame: false,
      passed: true,
      error: null,
      windowOk: null,
    } as RunRow,
  ]);

  it("flags a drop in accuracy and a rise in false blame as regressions", () => {
    const worse = buildResult(META, [
      { ...base, culpritOk: false, passed: false },
      ...ROWS.slice(1),
    ]);
    const comparison = compare(before, worse);
    const culprit = comparison.deltas.find((d) => d.label === "Culprit accuracy");
    expect(culprit?.regression).toBe(true);
    expect(culprit?.delta).toBeCloseTo(-0.5);
    expect(comparison.deltas.find((d) => d.label === "False-blame rate")?.regression).toBe(false);
    expect(comparison.regressions).toBe(1);
  });

  it("lists the scenarios whose pass rate changed", () => {
    const comparison = compare(before, after);
    expect(comparison.changedScenarios.map((s) => s.scenario)).toEqual(["a", "b"]);
    expect(comparison.regressions).toBe(0);
  });

  it("renders the comparison as Markdown", () => {
    expect(comparisonMarkdown(before, after)).toMatchInlineSnapshot(`
      "# Comparison: 0.0.0 (claude-haiku-5-5) -> 0.0.0 (claude-sonnet-5-5)

      | Metric | Before | After | Delta | Status |
      | --- | --- | --- | --- | --- |
      | Culprit accuracy | 0.500 | 1.000 | +0.500 | ok |
      | Window accuracy | 0.500 | 1.000 | +0.500 | ok |
      | False-blame rate | 0.500 | 0.000 | -0.500 | ok |
      | Healthy specificity | 0.500 | 1.000 | +0.500 | ok |
      | Evidence validity | 0.667 | 1.000 | +0.333 | ok |
      | Mean uncited numbers | 0.500 | 0.000 | -0.500 | ok |
      | Mean tool calls | 2.000 | 1.500 | -0.500 | ok |
      | Mean tokens | 962.500 | 687.500 | -275.000 | ok |
      | Mean cost (USD) | 0.011 | 0.009 | -0.003 | ok |
      | Duration p95 (ms) | 300.000 | 100.000 | -200.000 | ok |

      | Changed scenario | Before | After |
      | --- | --- | --- |
      | a | 50.0% | 100.0% |
      | b | 50.0% | 100.0% |

      Regressions: 0
      "
    `);
  });
});
