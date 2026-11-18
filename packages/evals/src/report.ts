import type { Grade } from "./graders.ts";
import type { RecordingMode } from "./recording-model.ts";
import type { RunRecord } from "./runner.ts";

export interface RunMeta {
  readonly agentVersion: string;
  readonly model: string;
  readonly mode: RecordingMode;
  /** ISO date, e.g. 2026-11-18. */
  readonly date: string;
  readonly suite: string;
  readonly trials: number;
}

export interface RunRow {
  readonly scenario: string;
  readonly trial: number;
  readonly healthy: boolean;
  readonly passed: boolean;
  readonly culpritOk: boolean;
  readonly windowOk: boolean | null;
  readonly mustMentionOk: boolean;
  readonly mustNotBlameOk: boolean;
  readonly falseBlame: boolean;
  readonly evidenceValid: boolean | null;
  readonly uncitedNumbers: number;
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly durationMs: number;
  readonly error: string | null;
}

export interface Aggregate {
  readonly runs: number;
  readonly errors: number;
  /** Faulty scenarios: an expected culprit was named. */
  readonly culpritAccuracy: number | null;
  /** Faulty scenarios that grade time: the answer's times overlap the true window. */
  readonly windowAccuracy: number | null;
  /** Runs that blamed an app which is not an expected culprit. */
  readonly falseBlameRate: number | null;
  /** Healthy scenarios: no app was blamed. */
  readonly healthySpecificity: number | null;
  readonly evidenceValidityRate: number | null;
  readonly meanUncitedNumbers: number | null;
  readonly meanModelCalls: number | null;
  readonly meanToolCalls: number | null;
  readonly meanTokens: number | null;
  readonly meanCostUsd: number | null;
  readonly totalTokens: number;
  readonly totalCostUsd: number | null;
  readonly p50DurationMs: number | null;
  readonly p95DurationMs: number | null;
}

export interface ScenarioSummary {
  readonly scenario: string;
  readonly healthy: boolean;
  readonly trials: number;
  readonly passRate: number;
}

export interface EvalResult {
  readonly meta: RunMeta;
  readonly aggregate: Aggregate;
  readonly scenarios: readonly ScenarioSummary[];
  readonly runs: readonly RunRow[];
}

export function rowOf(record: RunRecord, grade: Grade): RunRow {
  const { output } = record;
  const usage = output.usage;
  return {
    scenario: record.scenario.id,
    trial: record.trial,
    healthy: record.scenario.healthy,
    passed: grade.passed,
    culpritOk: grade.culpritOk,
    windowOk: grade.windowOk,
    mustMentionOk: grade.mustMentionOk,
    mustNotBlameOk: grade.mustNotBlameOk,
    falseBlame: grade.falseBlame,
    evidenceValid: grade.evidenceValid,
    uncitedNumbers: grade.uncitedNumbers,
    modelCalls: usage.modelCalls,
    toolCalls: usage.toolCalls,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costUsd: usage.costUsd,
    durationMs: output.durationMs,
    error: output.error ?? null,
  };
}

/** Share of `items` matching `predicate`, or null when there are none. */
function rate<T>(items: readonly T[], predicate: (item: T) => boolean): number | null {
  return items.length === 0 ? null : items.filter(predicate).length / items.length;
}

function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Nearest-rank percentile. */
function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index] ?? null;
}

export function aggregate(rows: readonly RunRow[]): Aggregate {
  const faulty = rows.filter((row) => !row.healthy);
  const healthy = rows.filter((row) => row.healthy);
  const answered = rows.filter((row) => row.evidenceValid !== null);
  const costs = rows.flatMap((row) => (row.costUsd === null ? [] : [row.costUsd]));
  const durations = rows.map((row) => row.durationMs);
  return {
    runs: rows.length,
    errors: rows.filter((row) => row.error !== null).length,
    culpritAccuracy: rate(faulty, (row) => row.culpritOk),
    windowAccuracy: rate(
      faulty.filter((row) => row.windowOk !== null),
      (row) => row.windowOk === true,
    ),
    falseBlameRate: rate(rows, (row) => row.falseBlame),
    healthySpecificity: rate(healthy, (row) => row.culpritOk),
    evidenceValidityRate: rate(answered, (row) => row.evidenceValid === true),
    meanUncitedNumbers: mean(rows.map((row) => row.uncitedNumbers)),
    meanModelCalls: mean(rows.map((row) => row.modelCalls)),
    meanToolCalls: mean(rows.map((row) => row.toolCalls)),
    meanTokens: mean(rows.map((row) => row.inputTokens + row.outputTokens)),
    meanCostUsd: mean(costs),
    totalTokens: rows.reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0),
    totalCostUsd:
      rows.some((row) => row.costUsd === null) || costs.length === 0
        ? null
        : costs.reduce((sum, cost) => sum + cost, 0),
    p50DurationMs: percentile(durations, 0.5),
    p95DurationMs: percentile(durations, 0.95),
  };
}

/** Pass rate per scenario over its trials, in first-seen order. */
export function scenarioSummaries(rows: readonly RunRow[]): ScenarioSummary[] {
  const groups = new Map<string, RunRow[]>();
  for (const row of rows) {
    groups.set(row.scenario, [...(groups.get(row.scenario) ?? []), row]);
  }
  return [...groups.entries()].map(([scenario, group]) => ({
    scenario,
    healthy: group.every((row) => row.healthy),
    trials: group.length,
    passRate: rate(group, (row) => row.passed) ?? 0,
  }));
}

export function buildResult(meta: RunMeta, rows: readonly RunRow[]): EvalResult {
  return { meta, aggregate: aggregate(rows), scenarios: scenarioSummaries(rows), runs: rows };
}

const pct = (value: number | null) => (value === null ? "n/a" : `${(value * 100).toFixed(1)}%`);
const num = (value: number | null, digits = 2) => (value === null ? "n/a" : value.toFixed(digits));
const usd = (value: number | null) => (value === null ? "n/a" : `$${value.toFixed(4)}`);

/** The Markdown table printed by the CLI and written to `results/latest.md`. */
export function toMarkdown(result: EvalResult): string {
  const { meta, aggregate: a } = result;
  const lines = [
    `# Eval results: ${meta.suite}`,
    "",
    `- Agent version: ${meta.agentVersion}`,
    `- Model: ${meta.model}`,
    `- Date: ${meta.date}`,
    `- Mode: ${meta.mode}`,
    `- Trials per scenario: ${meta.trials}`,
    `- Runs: ${a.runs} (errors: ${a.errors})`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Culprit accuracy | ${pct(a.culpritAccuracy)} |`,
    `| Window accuracy | ${pct(a.windowAccuracy)} |`,
    `| False-blame rate | ${pct(a.falseBlameRate)} |`,
    `| Healthy specificity | ${pct(a.healthySpecificity)} |`,
    `| Evidence validity | ${pct(a.evidenceValidityRate)} |`,
    `| Mean uncited numbers | ${num(a.meanUncitedNumbers)} |`,
    `| Mean model calls | ${num(a.meanModelCalls, 1)} |`,
    `| Mean tool calls | ${num(a.meanToolCalls, 1)} |`,
    `| Mean tokens | ${num(a.meanTokens, 0)} |`,
    `| Mean cost | ${usd(a.meanCostUsd)} |`,
    `| Total tokens | ${a.totalTokens} |`,
    `| Total cost | ${usd(a.totalCostUsd)} |`,
    `| Duration p50 / p95 | ${num(a.p50DurationMs, 0)} ms / ${num(a.p95DurationMs, 0)} ms |`,
    "",
    "| Scenario | Healthy | Trials | Pass rate |",
    "| --- | --- | --- | --- |",
    ...result.scenarios.map(
      (s) => `| ${s.scenario} | ${s.healthy ? "yes" : "no"} | ${s.trials} | ${pct(s.passRate)} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

type Direction = "higher" | "lower" | null;

/** The metrics `compare` reports, and which direction is an improvement. */
const COMPARED: readonly { key: keyof Aggregate; label: string; direction: Direction }[] = [
  { key: "culpritAccuracy", label: "Culprit accuracy", direction: "higher" },
  { key: "windowAccuracy", label: "Window accuracy", direction: "higher" },
  { key: "falseBlameRate", label: "False-blame rate", direction: "lower" },
  { key: "healthySpecificity", label: "Healthy specificity", direction: "higher" },
  { key: "evidenceValidityRate", label: "Evidence validity", direction: null },
  { key: "meanUncitedNumbers", label: "Mean uncited numbers", direction: null },
  { key: "meanToolCalls", label: "Mean tool calls", direction: null },
  { key: "meanTokens", label: "Mean tokens", direction: null },
  { key: "meanCostUsd", label: "Mean cost (USD)", direction: null },
  { key: "p95DurationMs", label: "Duration p95 (ms)", direction: null },
];

export interface MetricDelta {
  readonly label: string;
  readonly before: number | null;
  readonly after: number | null;
  readonly delta: number | null;
  readonly regression: boolean;
}

export interface Comparison {
  readonly deltas: readonly MetricDelta[];
  /** Scenarios whose pass rate differs between the two results. */
  readonly changedScenarios: readonly {
    scenario: string;
    before: number | null;
    after: number | null;
  }[];
  readonly regressions: number;
}

/** Deltas of `after` against `before`. A regression is a worse accuracy or false-blame rate. */
export function compare(before: EvalResult, after: EvalResult): Comparison {
  const deltas = COMPARED.map(({ key, label, direction }) => {
    const b = before.aggregate[key];
    const a = after.aggregate[key];
    const hasBoth = b !== null && a !== null;
    const regression =
      hasBoth &&
      ((direction === "higher" && a < b - 1e-9) || (direction === "lower" && a > b + 1e-9));
    return {
      label,
      before: b,
      after: a,
      delta: hasBoth ? a - b : null,
      regression,
    };
  });
  const passRates = new Map(before.scenarios.map((s) => [s.scenario, s.passRate]));
  const afterRates = new Map(after.scenarios.map((s) => [s.scenario, s.passRate]));
  const names = new Set([...passRates.keys(), ...afterRates.keys()]);
  const changedScenarios = [...names]
    .map((scenario) => ({
      scenario,
      before: passRates.get(scenario) ?? null,
      after: afterRates.get(scenario) ?? null,
    }))
    .filter((row) => row.before !== row.after);
  return {
    deltas,
    changedScenarios,
    regressions: deltas.filter((delta) => delta.regression).length,
  };
}

/** Markdown for `pnpm eval compare`: deltas, regression markers and changed scenarios. */
export function comparisonMarkdown(before: EvalResult, after: EvalResult): string {
  const comparison = compare(before, after);
  const signed = (value: number | null) =>
    value === null ? "n/a" : `${value >= 0 ? "+" : ""}${value.toFixed(3)}`;
  const lines = [
    `# Comparison: ${before.meta.agentVersion} (${before.meta.model}) -> ${after.meta.agentVersion} (${after.meta.model})`,
    "",
    "| Metric | Before | After | Delta | Status |",
    "| --- | --- | --- | --- | --- |",
    ...comparison.deltas.map((d) => {
      const status = d.regression ? "REGRESSION" : "ok";
      return `| ${d.label} | ${num(d.before, 3)} | ${num(d.after, 3)} | ${signed(d.delta)} | ${status} |`;
    }),
    "",
    comparison.changedScenarios.length === 0
      ? "No scenario changed its pass rate."
      : "| Changed scenario | Before | After |\n| --- | --- | --- |\n" +
        comparison.changedScenarios
          .map((s) => `| ${s.scenario} | ${pct(s.before)} | ${pct(s.after)} |`)
          .join("\n"),
    "",
    `Regressions: ${comparison.regressions}`,
    "",
  ];
  return lines.join("\n");
}
