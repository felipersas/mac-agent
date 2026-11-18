import type { AnomalyKind, AnomalySeverity } from "@mac-agent/shared";
import type { MetricsPort } from "../../ports/index.ts";
import type { SeriesPoint, TimeRange } from "../metrics.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../resolution.ts";

/**
 * Detectors: pure functions that look at recorded history and report
 * conditions worth the user's attention. No model is involved; an anomaly is
 * found the same way whether or not a provider is configured.
 *
 * Thresholds are fixed and conservative. `baseline-memory` replaces them with
 * what is normal for this particular Mac.
 */

export interface Candidate {
  readonly kind: AnomalyKind;
  /** An application, a login item label, or "system". */
  readonly subject: string;
  readonly severity: AnomalySeverity;
  readonly summary: string;
  readonly detail: Record<string, number | string>;
}

export interface DetectorConfig {
  /** Percent of one core an app must hold... */
  readonly cpuPct: number;
  /** ...for this long, in at least `cpuShare` of the samples. */
  readonly cpuWindowMs: number;
  readonly cpuShare: number;
  readonly memoryWindowMs: number;
  /** Growth that counts as a leak, in MB per minute. */
  readonly memoryMbPerMin: number;
  readonly pressureWindowMs: number;
  readonly diskWindowMs: number;
  readonly diskDropBytes: number;
  readonly energyWindowMs: number;
  /** Battery percent lost per hour that counts as a drain. */
  readonly energyPctPerHour: number;
  readonly thermalWindowMs: number;
  /** Average CPU of an app never seen before that makes it "new and heavy". */
  readonly newAppCpuPct: number;
  readonly newLoginItemMs: number;
}

export const DEFAULT_DETECTORS: DetectorConfig = {
  cpuPct: 80,
  cpuWindowMs: 10 * MINUTE_MS,
  cpuShare: 0.9,
  memoryWindowMs: 30 * MINUTE_MS,
  memoryMbPerMin: 20,
  pressureWindowMs: 5 * MINUTE_MS,
  diskWindowMs: HOUR_MS,
  diskDropBytes: 5 * 1024 ** 3,
  energyWindowMs: 30 * MINUTE_MS,
  energyPctPerHour: 20,
  thermalWindowMs: 5 * MINUTE_MS,
  newAppCpuPct: 50,
  newLoginItemMs: DAY_MS,
};

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const round = (value: number, digits = 0) => Math.round(value * 10 ** digits) / 10 ** digits;

/** A window is judged only when samples cover most of it: no verdicts on thin data. */
function covers(points: readonly SeriesPoint[], range: TimeRange): boolean {
  const first = points[0];
  const last = points.at(-1);
  return (
    first !== undefined &&
    last !== undefined &&
    last.ts - first.ts >= 0.8 * (range.toMs - range.fromMs)
  );
}

/** Least-squares slope of the averages, per millisecond. */
function slope(points: readonly SeriesPoint[]): number {
  const n = points.length;
  const meanT = points.reduce((sum, point) => sum + point.ts, 0) / n;
  const meanV = points.reduce((sum, point) => sum + point.avg, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (const point of points) {
    numerator += (point.ts - meanT) * (point.avg - meanV);
    denominator += (point.ts - meanT) ** 2;
  }
  return denominator === 0 ? 0 : numerator / denominator;
}

type Detector = (metrics: MetricsPort, now: number, config: DetectorConfig) => Candidate[];

const window = (now: number, lengthMs: number): TimeRange => ({
  fromMs: now - lengthMs,
  toMs: now + 1,
});

/** An application holding a core or more for the whole window. A short spike does not count. */
export const sustainedCpu: Detector = (metrics, now, config) => {
  const range = window(now, config.cpuWindowMs);
  return metrics
    .topConsumers({ metric: "cpu", groupBy: "application", range, limit: 8 })
    .filter((entry) => entry.avg >= config.cpuPct * config.cpuShare)
    .flatMap((entry) => {
      const { points } = metrics.series(
        { kind: "app", application: entry.name, metric: "cpu" },
        range,
      );
      const high = points.filter((point) => point.avg >= config.cpuPct).length;
      if (!covers(points, range) || high < config.cpuShare * points.length) {
        return [];
      }
      const peak = Math.max(...points.map((point) => point.max));
      return [
        {
          kind: "sustainedCpu" as const,
          subject: entry.name,
          severity: entry.avg >= 2 * config.cpuPct ? ("critical" as const) : ("warning" as const),
          summary: `${entry.name} has averaged ${round(entry.avg)}% of a core for ${round(config.cpuWindowMs / MINUTE_MS)} minutes.`,
          detail: { averagePct: round(entry.avg, 1), peakPct: round(peak, 1) },
        },
      ];
    });
};

/** An application whose memory climbs steadily, without ever giving any back. */
export const memoryGrowth: Detector = (metrics, now, config) => {
  const range = window(now, config.memoryWindowMs);
  return metrics
    .topConsumers({ metric: "memory", groupBy: "application", range, limit: 8 })
    .flatMap((entry) => {
      const { points } = metrics.series(
        { kind: "app", application: entry.name, metric: "memory" },
        range,
      );
      const first = points[0];
      const last = points.at(-1);
      if (first === undefined || last === undefined || !covers(points, range)) {
        return [];
      }
      const mbPerMin = (slope(points) * MINUTE_MS) / MB;
      // A drop of more than 5% anywhere means it is churning, not leaking.
      const dropped = points.some((point, index) => {
        const previous = points[index - 1];
        return previous !== undefined && point.avg < previous.avg * 0.95;
      });
      if (mbPerMin < config.memoryMbPerMin || dropped) {
        return [];
      }
      return [
        {
          kind: "memoryGrowth" as const,
          subject: entry.name,
          severity: "warning" as const,
          summary: `${entry.name} has been growing by about ${round(mbPerMin)} MB per minute and now uses ${round(last.avg / GB, 1)} GB.`,
          detail: {
            mbPerMin: round(mbPerMin, 1),
            fromMb: round(first.avg / MB),
            toMb: round(last.avg / MB),
          },
        },
      ];
    });
};

/** Memory pressure held above normal while swap keeps growing. */
export const memoryPressure: Detector = (metrics, now, config) => {
  const range = window(now, config.pressureWindowMs);
  const pressure = metrics.series({ kind: "system", metric: "memPressure" }, range).points;
  const swap = metrics.series({ kind: "system", metric: "swapUsed" }, range).points;
  const [firstSwap, lastSwap] = [swap[0], swap.at(-1)];
  if (
    !covers(pressure, range) ||
    pressure.some((point) => point.avg < 1) ||
    firstSwap === undefined ||
    lastSwap === undefined ||
    lastSwap.avg <= firstSwap.avg
  ) {
    return [];
  }
  const level = Math.max(...pressure.map((point) => point.max));
  return [
    {
      kind: "memoryPressure",
      subject: "system",
      severity: level >= 2 ? "critical" : "warning",
      summary: `Memory pressure has been ${level >= 2 ? "critical" : "elevated"} for ${round(config.pressureWindowMs / MINUTE_MS)} minutes and swap is growing.`,
      detail: { level, swapGrowthMb: round((lastSwap.avg - firstSwap.avg) / MB) },
    },
  ];
};

/** Free disk space falling fast. */
export const diskDrop: Detector = (metrics, now, config) => {
  const range = window(now, config.diskWindowMs);
  const { points } = metrics.series({ kind: "system", metric: "diskFree" }, range);
  const [first, last] = [points[0], points.at(-1)];
  if (first === undefined || last === undefined || first.avg - last.avg < config.diskDropBytes) {
    return [];
  }
  return [
    {
      kind: "diskDrop",
      subject: "system",
      severity: last.avg < 10 * GB ? "critical" : "warning",
      summary: `Free disk space fell by ${round((first.avg - last.avg) / GB, 1)} GB in the last hour; ${round(last.avg / GB, 1)} GB are left.`,
      detail: { droppedGb: round((first.avg - last.avg) / GB, 1), freeGb: round(last.avg / GB, 1) },
    },
  ];
};

/** The battery emptying quickly while unplugged. */
export const energyDrain: Detector = (metrics, now, config) => {
  const range = window(now, config.energyWindowMs);
  const power = metrics.series({ kind: "system", metric: "onAc" }, range).points;
  const battery = metrics.series({ kind: "system", metric: "batteryPct" }, range).points;
  const [first, last] = [battery[0], battery.at(-1)];
  if (
    first === undefined ||
    last === undefined ||
    !covers(battery, range) ||
    power.some((point) => point.max > 0)
  ) {
    return [];
  }
  const perHour = ((first.avg - last.avg) / (last.ts - first.ts)) * HOUR_MS;
  if (perHour < config.energyPctPerHour) {
    return [];
  }
  const top = metrics.topConsumers({
    metric: "energy",
    groupBy: "application",
    range,
    limit: 1,
  })[0];
  return [
    {
      kind: "energyDrain",
      subject: "system",
      severity: "warning",
      summary:
        `The battery is draining at about ${round(perHour)}% per hour` +
        (top === undefined ? "." : `; ${top.name} has the highest energy impact.`),
      detail: {
        pctPerHour: round(perHour, 1),
        ...(top === undefined ? {} : { topEnergyApp: top.name }),
      },
    },
  ];
};

/** The system hot enough to slow itself down, for the whole window. */
export const thermalThrottle: Detector = (metrics, now, config) => {
  const range = window(now, config.thermalWindowMs);
  const { points } = metrics.series({ kind: "system", metric: "thermalState" }, range);
  if (!covers(points, range) || points.some((point) => point.avg < 2)) {
    return [];
  }
  return [
    {
      kind: "thermalThrottle",
      subject: "system",
      severity: Math.max(...points.map((point) => point.max)) >= 3 ? "critical" : "warning",
      summary: `The Mac has been hot enough to throttle for ${round(config.thermalWindowMs / MINUTE_MS)} minutes.`,
      detail: { level: Math.max(...points.map((point) => point.max)) },
    },
  ];
};

/** An application that uses a lot of CPU and was never recorded before today. */
export const newHeavyApp: Detector = (metrics, now, config) => {
  const range = window(now, config.cpuWindowMs);
  const earlier = { fromMs: now - 30 * DAY_MS, toMs: now - DAY_MS };
  const recorded = metrics.dataRange();
  // Without at least an hour of older history every application looks new.
  if (recorded === null || recorded.firstTs > earlier.toMs - HOUR_MS) {
    return [];
  }
  return metrics
    .topConsumers({ metric: "cpu", groupBy: "application", range, limit: 5 })
    .filter((entry) => entry.avg >= config.newAppCpuPct)
    .filter(
      (entry) =>
        metrics.series({ kind: "app", application: entry.name, metric: "cpu" }, earlier).points
          .length === 0,
    )
    .map((entry) => ({
      kind: "newHeavyApp" as const,
      subject: entry.name,
      severity: "info" as const,
      summary: `${entry.name} was not seen before today and is using ${round(entry.avg)}% of a core.`,
      detail: { averagePct: round(entry.avg, 1) },
    }));
};

/** Something new that starts automatically. */
export const newLoginItem: Detector = (metrics, now, config) =>
  metrics
    .loginItems()
    .filter((item) => item.isNew && item.firstSeen >= now - config.newLoginItemMs)
    .map((item) => ({
      kind: "newLoginItem" as const,
      subject: item.label,
      severity: "info" as const,
      summary: `${item.label} was added to the items that start automatically.`,
      detail: { path: item.path, kind: item.kind },
    }));

export const DETECTORS: readonly Detector[] = [
  sustainedCpu,
  memoryGrowth,
  memoryPressure,
  diskDrop,
  energyDrain,
  thermalThrottle,
  newHeavyApp,
  newLoginItem,
];

/** Runs every detector; one failing detector does not hide the others. */
export function detectAnomalies(
  metrics: MetricsPort,
  now: number,
  config: DetectorConfig = DEFAULT_DETECTORS,
): Candidate[] {
  return DETECTORS.flatMap((detector) => {
    try {
      return detector(metrics, now, config);
    } catch {
      return [];
    }
  });
}
