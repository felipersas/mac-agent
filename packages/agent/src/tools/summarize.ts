import type { DataRange, Gap, Series, SeriesPoint, TimeRange } from "../domain/metrics.ts";
import { formatLocal } from "../domain/time-range.ts";

/** How a metric's stored values are presented to the model. */
export interface Unit {
  readonly label: string;
  readonly scale: (value: number) => number;
}

const round = (value: number, digits = 1): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export const UNITS = {
  cpu: { label: "percent of one core (100 = one full core)", scale: (v: number) => round(v) },
  systemCpu: { label: "percent of the whole machine", scale: (v: number) => round(v) },
  memory: { label: "MB", scale: (v: number) => round(v / 1024 ** 2, 0) },
  energy: { label: "energy impact score", scale: (v: number) => round(v) },
  level: { label: "level", scale: (v: number) => round(v, 2) },
  percent: { label: "percent", scale: (v: number) => round(v) },
  gb: { label: "GB", scale: (v: number) => round(v / 1024 ** 3) },
  load: { label: "load average", scale: (v: number) => round(v, 2) },
} satisfies Record<string, Unit>;

export const PROCESS_UNITS = {
  cpu: UNITS.cpu,
  memory: UNITS.memory,
  energy: UNITS.energy,
} as const;

export interface Peak {
  readonly start: string;
  readonly durationSeconds: number;
  readonly peak: number;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

/**
 * Notable peaks: runs of consecutive points whose maximum stands well above
 * the series' usual level. At most three, highest first. Deterministic, so
 * the model reports spikes instead of guessing them.
 */
export function findPeaks(series: Series, timeZone: string, unit: Unit): Peak[] {
  const { points } = series;
  if (points.length < 4) {
    return [];
  }
  const maxima = points.map((point) => point.max);
  const mean = maxima.reduce((a, b) => a + b, 0) / maxima.length;
  const deviation = Math.sqrt(maxima.reduce((a, b) => a + (b - mean) ** 2, 0) / maxima.length);
  if (deviation === 0) {
    return [];
  }
  const threshold = Math.max(1.5 * median(maxima), mean + 2 * deviation);
  const steps = points.slice(1).map((point, index) => point.ts - (points[index]?.ts ?? point.ts));
  const step = series.bucketMs > 0 ? series.bucketMs : median(steps);

  const runs: SeriesPoint[][] = [];
  let previous: SeriesPoint | null = null;
  for (const point of points) {
    if (point.max >= threshold) {
      const current = runs.at(-1);
      if (current !== undefined && previous !== null && point.ts - previous.ts <= 1.5 * step) {
        current.push(point);
      } else {
        runs.push([point]);
      }
      previous = point;
    }
  }
  return runs
    .map((run) => ({
      start: formatLocal(run[0]?.ts ?? 0, timeZone),
      durationSeconds: Math.round(((run.at(-1)?.ts ?? 0) - (run[0]?.ts ?? 0) + step) / 1000),
      peak: unit.scale(Math.max(...run.map((point) => point.max))),
    }))
    .sort((a, b) => b.peak - a.peak)
    .slice(0, 3);
}

const GAP_REASONS: Record<Gap["kind"], string> = {
  sleep: "the Mac was asleep",
  paused: "collection was paused",
  stopped: "the app was not running",
};

/** Why a range has no samples, in words the model can repeat. */
export function explainNoData(
  range: TimeRange,
  gaps: readonly Gap[],
  recorded: DataRange | null,
  timeZone: string,
): string {
  if (recorded === null) {
    return "No data has been recorded yet.";
  }
  if (range.toMs <= recorded.firstTs) {
    return `No data exists for this period: recording started on ${formatLocal(recorded.firstTs, timeZone)}.`;
  }
  const covered = new Map<Gap["kind"], number>();
  for (const gap of gaps) {
    covered.set(gap.kind, (covered.get(gap.kind) ?? 0) + gap.end - gap.start);
  }
  const [kind, duration] = [...covered.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (
    kind !== undefined &&
    duration !== undefined &&
    duration >= 0.5 * (range.toMs - range.fromMs)
  ) {
    return `No data was recorded in this period because ${GAP_REASONS[kind]}.`;
  }
  return "No data was recorded in this period (this is not the same as zero usage).";
}

export function describeGaps(gaps: readonly Gap[], timeZone: string): Record<string, string>[] {
  return gaps.map((gap) => ({
    reason: GAP_REASONS[gap.kind],
    from: formatLocal(gap.start, timeZone),
    to: formatLocal(gap.end, timeZone),
  }));
}

/** Up to `count` evenly spaced points, so the model sees the shape of a series. */
function sample(points: readonly SeriesPoint[], count: number): SeriesPoint[] {
  if (points.length <= count) {
    return [...points];
  }
  return Array.from(
    { length: count },
    (_, index) => points[Math.round((index * (points.length - 1)) / (count - 1))],
  ).filter((point): point is SeriesPoint => point !== undefined);
}

const RESOLUTION_NOTES = {
  raw: "individual samples (about every 5 seconds)",
  minute: "1-minute summaries",
  hour: "1-hour summaries",
} as const;

export function describeResolution(series: Series): string {
  const base = RESOLUTION_NOTES[series.resolution];
  return series.bucketMs > 0
    ? `${base}, grouped into ${Math.round(series.bucketMs / 1000)}-second points`
    : base;
}

/** Average, extremes, peaks, gaps and a few sample points of a series. */
export function summarizeSeries(
  series: Series,
  timeZone: string,
  unit: Unit,
): Record<string, unknown> {
  const averages = series.points.map((point) => point.avg);
  return {
    unit: unit.label,
    resolution: describeResolution(series),
    average: unit.scale(averages.reduce((a, b) => a + b, 0) / averages.length),
    minimum: unit.scale(Math.min(...averages)),
    maximum: unit.scale(Math.max(...series.points.map((point) => point.max))),
    peaks: findPeaks(series, timeZone, unit),
    gaps: describeGaps(series.gaps, timeZone),
    samples: sample(series.points, 8).map((point) => ({
      time: formatLocal(point.ts, timeZone),
      average: unit.scale(point.avg),
      maximum: unit.scale(point.max),
    })),
  };
}
