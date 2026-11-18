import type { Anomaly, ChartSpec, Fact } from "@mac-agent/shared";
import type { MetricsPort } from "../../ports/index.ts";
import type { ProcessMetric, SeriesPoint, SystemMetric, TimeRange } from "../metrics.ts";

/**
 * The facts of a report: every figure it may show, computed here from
 * recorded history. The model never produces a number; it refers to these.
 */

const mean = (points: readonly SeriesPoint[]) =>
  points.length === 0 ? null : points.reduce((sum, point) => sum + point.avg, 0) / points.length;
const peak = (points: readonly SeriesPoint[]) =>
  points.length === 0 ? null : Math.max(...points.map((point) => point.max));

export function previousRange(range: TimeRange): TimeRange {
  return { fromMs: range.fromMs - (range.toMs - range.fromMs), toMs: range.fromMs };
}

export function collectFacts(
  metrics: MetricsPort,
  range: TimeRange,
  anomalies: readonly Anomaly[],
): Fact[] {
  const before = previousRange(range);
  const facts: Fact[] = [];

  const add = (
    id: string,
    label: string,
    unit: Fact["unit"],
    value: number | string | null,
    previous: number | null = null,
  ) => {
    if (value !== null) {
      facts.push({
        id,
        label,
        unit,
        value,
        delta: typeof value === "number" && previous !== null ? value - previous : null,
      });
    }
  };
  const system = (metric: SystemMetric, at: TimeRange) =>
    metrics.series({ kind: "system", metric }, at).points;

  const cpu = system("cpuPct", range);
  const cpuBefore = system("cpuPct", before);
  add("cpu_avg", "Average CPU of the whole machine", "percent", mean(cpu), mean(cpuBefore));
  add("cpu_peak", "Highest CPU of the whole machine", "percent", peak(cpu), peak(cpuBefore));

  const memory = system("memUsed", range);
  const memoryBefore = system("memUsed", before);
  add("mem_avg", "Average memory in use", "bytes", mean(memory), mean(memoryBefore));
  add("mem_peak", "Highest memory in use", "bytes", peak(memory), peak(memoryBefore));

  const pressured = (points: readonly SeriesPoint[]) =>
    points.length === 0
      ? null
      : (100 * points.filter((point) => point.max >= 1).length) / points.length;
  add(
    "pressure_share",
    "Share of time under memory pressure",
    "percent",
    pressured(system("memPressure", range)),
    pressured(system("memPressure", before)),
  );

  const disk = system("diskFree", range);
  const [diskFirst, diskLast] = [disk[0], disk.at(-1)];
  if (diskFirst !== undefined && diskLast !== undefined) {
    facts.push({
      id: "disk_free",
      label: "Free disk space at the end of the period",
      unit: "bytes",
      value: diskLast.avg,
      delta: diskLast.avg - diskFirst.avg,
    });
  }

  const battery = system("batteryPct", range);
  add(
    "battery_low",
    "Lowest battery level",
    "percent",
    battery.length === 0 ? null : Math.min(...battery.map((point) => point.avg)),
  );

  const asleep = metrics
    .series({ kind: "system", metric: "cpuPct" }, range)
    .gaps.filter((gap) => gap.kind === "sleep")
    .reduce((sum, gap) => sum + gap.end - gap.start, 0);
  add("asleep", "Time asleep", "duration", asleep);

  const rankings: [ProcessMetric, string, Fact["unit"]][] = [
    ["cpu", "CPU", "percent"],
    ["memory", "memory", "bytes"],
    ["energy", "energy impact", "score"],
  ];
  for (const [metric, word, unit] of rankings) {
    const query = { metric, groupBy: "application" as const, limit: 3 };
    const earlier = new Map(
      metrics.topConsumers({ ...query, range: before, limit: 50 }).map((e) => [e.name, e.avg]),
    );
    metrics.topConsumers({ ...query, range }).forEach((entry, index) => {
      const rank = index + 1;
      add(`top_${metric}_${rank}_name`, `Application #${rank} by ${word}`, "text", entry.name);
      add(
        `top_${metric}_${rank}`,
        `Average ${word} of ${entry.name}`,
        unit,
        entry.avg,
        earlier.get(entry.name) ?? null,
      );
    });
  }

  add("anomalies", "Anomalies detected", "count", anomalies.length);
  anomalies.slice(0, 5).forEach((anomaly, index) => {
    add(`anomaly_${index + 1}`, `Anomaly ${index + 1}`, "text", anomaly.summary);
  });
  return facts;
}

/** The charts every report has: the machine's CPU and memory, and its busiest app. */
export function reportCharts(facts: readonly Fact[], range: TimeRange, id: string): ChartSpec[] {
  const chart = (
    suffix: string,
    title: string,
    metric: ChartSpec["metric"],
    application: string | null,
  ): ChartSpec => ({
    id: `${id}_${suffix}`,
    title,
    metric,
    application,
    fromMs: range.fromMs,
    toMs: range.toMs,
  });
  const top = facts.find((fact) => fact.id === "top_cpu_1_name")?.value;
  return [
    chart("cpu", "CPU of the whole machine", "cpu", null),
    chart("memory", "Memory in use", "memory", null),
    ...(typeof top === "string" ? [chart("top", `CPU of ${top}`, "cpu", top)] : []),
  ];
}
