import type {
  ProcessMetric,
  Series,
  SeriesPoint,
  SeriesTarget,
  SystemMetric,
  SystemSnapshot,
  TimeRange,
  TopEntry,
  TopQuery,
} from "../../domain/metrics.ts";
import { bucketWidth, MAX_POINTS, nativeStep, pickResolution } from "../../domain/resolution.ts";
import type { MetricsPort } from "../../ports/index.ts";
import type { History, ProcessTick, Tick } from "./history.ts";

const processValue = (process: ProcessTick, metric: ProcessMetric): number =>
  metric === "cpu" ? process.cpu : metric === "memory" ? process.mem : (process.energy ?? 0);

function systemValue(tick: Tick, metric: SystemMetric): number | null {
  const value = tick.system[metric];
  return typeof value === "boolean" ? Number(value) : value;
}

const appName = (process: ProcessTick) => process.application ?? process.name;

/** In-memory `MetricsPort` over a synthetic history. Touches nothing real. */
export function createFakeMetrics(history: History): MetricsPort {
  const within = (range: TimeRange) =>
    history.ticks.filter((tick) => tick.ts >= range.fromMs && tick.ts < range.toMs);

  function valueAt(tick: Tick, target: SeriesTarget): number | null {
    if (target.kind === "system") {
      return systemValue(tick, target.metric);
    }
    const members =
      target.kind === "app"
        ? tick.processes.filter((process) => appName(process) === target.application)
        : tick.processes;
    if (members.length === 0) {
      return null;
    }
    return members.reduce((sum, process) => sum + processValue(process, target.metric), 0);
  }

  return {
    series(target, range): Series {
      const resolution = pickResolution(range, history.now);
      const samples = within(range).flatMap((tick) => {
        const value = valueAt(tick, target);
        return value === null ? [] : [{ ts: tick.ts, value }];
      });
      const gaps = history.gaps
        .filter((gap) => gap.end > range.fromMs && gap.start < range.toMs)
        .map((gap) => ({
          ...gap,
          start: Math.max(gap.start, range.fromMs),
          end: Math.min(gap.end, range.toMs),
        }));
      if (resolution === "raw" && samples.length <= MAX_POINTS) {
        const points = samples.map(({ ts, value }) => ({ ts, avg: value, max: value }));
        return { resolution, bucketMs: 0, points, gaps };
      }
      const width = bucketWidth(resolution, range);
      const buckets = new Map<number, number[]>();
      for (const { ts, value } of samples) {
        const bucket = Math.floor(ts / width) * width;
        buckets.set(bucket, [...(buckets.get(bucket) ?? []), value]);
      }
      const points: SeriesPoint[] = [...buckets.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([ts, values]) => ({
          ts,
          avg: values.reduce((sum, value) => sum + value, 0) / values.length,
          max: Math.max(...values),
        }));
      return { resolution, bucketMs: width, points, gaps };
    },

    topConsumers(query: TopQuery): TopEntry[] {
      const step = nativeStep(pickResolution(query.range, history.now));
      const from = Math.floor(query.range.fromMs / step) * step;
      const ticks = within({ fromMs: from, toMs: query.range.toMs });
      if (ticks.length === 0) {
        return [];
      }
      const totals = new Map<string, { sum: number; max: number }>();
      for (const tick of ticks) {
        const perKey = new Map<string, number>();
        for (const process of tick.processes) {
          const key = query.groupBy === "application" ? appName(process) : process.name;
          perKey.set(key, (perKey.get(key) ?? 0) + processValue(process, query.metric));
        }
        for (const [key, value] of perKey) {
          const entry = totals.get(key) ?? { sum: 0, max: 0 };
          totals.set(key, { sum: entry.sum + value, max: Math.max(entry.max, value) });
        }
      }
      const grand = [...totals.values()].reduce((sum, entry) => sum + entry.sum, 0);
      return [...totals.entries()]
        .map(([name, entry]) => ({
          name,
          avg: entry.sum / ticks.length,
          max: query.metric === "energy" ? null : entry.max,
          share: grand > 0 ? entry.sum / grand : 0,
        }))
        .sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name))
        .slice(0, query.limit);
    },

    latestSystem(): SystemSnapshot | null {
      const tick = history.ticks.at(-1);
      return tick === undefined ? null : { ts: tick.ts, ...tick.system };
    },

    loginItems: () => [...history.loginItems].sort((a, b) => a.label.localeCompare(b.label)),
    diskUsage: () => history.disk,

    applications() {
      const names = new Set<string>();
      for (const tick of history.ticks) {
        for (const process of tick.processes) {
          names.add(appName(process));
        }
      }
      return [...names].sort();
    },

    dataRange() {
      const first = history.ticks[0];
      const last = history.ticks.at(-1);
      return first === undefined || last === undefined
        ? null
        : { firstTs: first.ts, lastTs: last.ts };
    },
  };
}
