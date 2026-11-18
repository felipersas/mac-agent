import type { ChartGap, ChartPoint } from "./chart/series-option.ts";
import { formatBytes, formatPercent, formatScore } from "./format.ts";
import type { SeriesResponse, TopMetric } from "./ipc.ts";

export interface SeriesData {
  readonly points: ChartPoint[];
  readonly gaps: ChartGap[];
}

/** Drops incomplete points and gaps from a series response. */
export function toSeriesData(response: SeriesResponse): SeriesData {
  const points = response.points.flatMap((point) =>
    point.ts === null || point.avg === null || point.max === null
      ? []
      : [{ ts: point.ts, avg: point.avg, max: point.max }],
  );
  const gaps = response.gaps.flatMap((gap) =>
    gap.start === null || gap.end === null
      ? []
      : [{ start: gap.start, end: gap.end, kind: gap.kind }],
  );
  return { points, gaps };
}

export const PRESSURE_LABELS = ["Normal", "Warning", "Critical"] as const;
export const THERMAL_LABELS = ["Nominal", "Fair", "Serious", "Critical"] as const;

/** Severity of a discrete level: 0 is fine, the top level is critical. */
export type Severity = "ok" | "warn" | "crit";

export function severity(level: number, levels: number): Severity {
  if (level <= 0) {
    return "ok";
  }
  return level >= levels - 1 ? "crit" : "warn";
}

export const TOP_METRICS = [
  { id: "cpu", label: "CPU" },
  { id: "memory", label: "Memory" },
  { id: "energy", label: "Energy" },
] as const satisfies readonly { id: TopMetric; label: string }[];

/** A consumer's value in the unit of its metric. */
export function formatTopValue(metric: TopMetric, value: number | null | undefined): string {
  switch (metric) {
    case "cpu":
      return formatPercent(value);
    case "memory":
      return formatBytes(value);
    case "energy":
      return formatScore(value);
  }
}
