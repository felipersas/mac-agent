import type {
  DiskUsage,
  Gap,
  GapKind,
  LoginItem,
  ProcessMetric,
  Resolution,
  Series,
  SeriesPoint,
  SeriesTarget,
  SystemMetric,
  SystemSnapshot,
  TimeRange,
  TopEntry,
  TopQuery,
} from "../domain/metrics.ts";
import { bucketWidth, MAX_POINTS, nativeStep, pickResolution } from "../domain/resolution.ts";
import type { ClockPort, MetricsPort } from "../ports/index.ts";
import type { SqlDriver, SqlRow, SqlValue } from "./sql/driver.ts";

/** Schema versions of `metrics.db` this reader understands. */
const KNOWN_SCHEMA_VERSIONS = ["1"];

const SYSTEM_COLUMN: Record<SystemMetric, string> = {
  cpuPct: "cpu_pct",
  memUsed: "mem_used",
  memPressure: "mem_pressure",
  swapUsed: "swap_used",
  load1: "load1",
  diskFree: "disk_free",
  batteryPct: "battery_pct",
  onAc: "on_ac",
  thermalState: "thermal_state",
};

const RAW_PROCESS_COLUMN: Record<ProcessMetric, string> = {
  cpu: "cpu_pct",
  memory: "mem_bytes",
  energy: "energy",
};

/** (sum over a bucket's samples, maximum) for one process rollup row. */
const ROLLUP_PROCESS: Record<ProcessMetric, readonly [string, string]> = {
  cpu: ["cpu_avg * samples", "cpu_max"],
  memory: ["mem_avg * samples", "mem_max"],
  energy: ["energy_sum", "energy_sum / samples"],
};

const NOT_OTHER = "NOT (i.exe_path = '' AND i.name = 'other')";
const APP_NAME = "COALESCE(i.app_group, i.name)";

const num = (value: SqlValue | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

function rollupTable(resolution: Resolution, system: boolean): string {
  const suffix = resolution === "minute" ? "1m" : "1h";
  return `${system ? "system" : "process"}_rollup_${suffix}`;
}

type GapEvent = "sleep" | "wake" | "pause" | "resume" | "start" | "stop";
const GAP_OPENERS: Partial<Record<GapEvent, GapKind>> = {
  sleep: "sleep",
  pause: "paused",
  stop: "stopped",
};
const GAP_CLOSERS: Record<GapKind, readonly GapEvent[]> = {
  sleep: ["wake", "start"],
  stopped: ["start", "wake"],
  paused: ["resume"],
};

/** Turns the ordered power-event log into gap segments; an open gap runs to `horizon`. */
export function computeGaps(
  events: readonly (readonly [number, string])[],
  horizon: number,
): Gap[] {
  const gaps: Gap[] = [];
  let open: { start: number; kind: GapKind } | null = null;
  for (const [ts, kind] of events) {
    if (open === null) {
      const opened = GAP_OPENERS[kind as GapEvent];
      if (opened !== undefined) {
        open = { start: ts, kind: opened };
      }
    } else if (GAP_CLOSERS[open.kind].includes(kind as GapEvent)) {
      gaps.push({ start: open.start, end: ts, kind: open.kind });
      open = null;
    }
  }
  if (open !== null) {
    gaps.push({ start: open.start, end: Math.max(horizon, open.start), kind: open.kind });
  }
  return gaps;
}

/**
 * `MetricsPort` over the collector's `metrics.db`, opened read-only. Mirrors
 * the Rust query layer's rules (`docs/metrics-schema.md`): age-aware
 * resolution, the `other` row counted in totals but never ranked, at most
 * 2000 points per series.
 */
export function createSqliteMetrics(db: SqlDriver, clock: ClockPort): MetricsPort {
  db.exec("PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;");
  const version = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value;
  if (!KNOWN_SCHEMA_VERSIONS.includes(String(version))) {
    throw new Error(
      `metrics.db has schema version ${String(version)}, which this agent cannot read`,
    );
  }

  const all = (sql: string, params: SqlValue[]) => db.prepare(sql).all(...params);
  const one = (sql: string, params: SqlValue[] = []) => db.prepare(sql).get(...params);

  function gapsIn(range: TimeRange): Gap[] {
    const before = one("SELECT ts, kind FROM power_event WHERE ts < ? ORDER BY ts DESC LIMIT 1", [
      range.fromMs,
    ]);
    const inside = all("SELECT ts, kind FROM power_event WHERE ts >= ? AND ts <= ? ORDER BY ts", [
      range.fromMs,
      range.toMs,
    ]);
    const events = [...(before === undefined ? [] : [before]), ...inside].map(
      (row) => [Number(row.ts), String(row.kind)] as const,
    );
    return computeGaps(events, range.toMs)
      .filter((gap) => gap.end > range.fromMs && gap.start < range.toMs)
      .map((gap) => ({
        kind: gap.kind,
        start: Math.max(gap.start, range.fromMs),
        end: Math.min(gap.end, range.toMs),
      }));
  }

  /** A FROM clause whose rows have (`t`, value columns), plus how to aggregate them. */
  function source(
    target: SeriesTarget,
    resolution: Resolution,
    from: number,
    to: number,
  ): { table: string; params: SqlValue[]; avg: string; max: string } {
    const raw = resolution === "raw";
    if (target.kind === "system") {
      const column = SYSTEM_COLUMN[target.metric];
      return raw
        ? {
            table: `(SELECT ts AS t, ${column} AS v FROM system_sample WHERE ts >= ? AND ts < ?)`,
            params: [from, to],
            avg: "AVG(v)",
            max: "MAX(v)",
          }
        : {
            table: `(SELECT bucket AS t, ${column}_avg AS a, ${column}_max AS m, samples FROM ${rollupTable(resolution, true)} WHERE bucket >= ? AND bucket < ?)`,
            params: [from, to],
            avg: "SUM(a * samples) * 1.0 / NULLIF(SUM(CASE WHEN a IS NOT NULL THEN samples END), 0)",
            max: "MAX(m)",
          };
    }
    const member = target.kind === "app" ? `AND ${APP_NAME} = ? AND ${NOT_OTHER}` : "";
    const params: SqlValue[] = target.kind === "app" ? [from, to, target.application] : [from, to];
    if (raw) {
      return {
        table: `(SELECT r.ts AS t, SUM(r.${RAW_PROCESS_COLUMN[target.metric]}) AS v
                 FROM process_sample r JOIN process_identity i ON i.id = r.identity_id
                 WHERE r.ts >= ? AND r.ts < ? ${member} GROUP BY r.ts)`,
        params,
        avg: "AVG(v)",
        max: "MAX(v)",
      };
    }
    const [sum, max] = ROLLUP_PROCESS[target.metric];
    return {
      table: `(SELECT r.bucket AS t, SUM(r.${sum}) * 1.0 / MAX(r.samples) AS a,
                      SUM(r.${max}) AS m, MAX(r.samples) AS samples
               FROM ${rollupTable(resolution, false)} r
               JOIN process_identity i ON i.id = r.identity_id
               WHERE r.bucket >= ? AND r.bucket < ? ${member} GROUP BY r.bucket)`,
      params,
      avg: "SUM(a * samples) * 1.0 / SUM(samples)",
      max: "MAX(m)",
    };
  }

  const toPoints = (rows: SqlRow[]): SeriesPoint[] =>
    rows.flatMap((row) => {
      const avg = num(row.a);
      const max = num(row.m);
      return avg === null || max === null ? [] : [{ ts: Number(row.t), avg, max }];
    });

  return {
    series(target, range): Series {
      const resolution = pickResolution(range, clock.now());
      const step = nativeStep(resolution);
      const from = Math.floor(range.fromMs / step) * step;
      const { table, params, avg, max } = source(target, resolution, from, range.toMs);
      const gaps = gapsIn(range);

      if (resolution === "raw") {
        const count = num(one(`SELECT COUNT(*) AS c FROM ${table}`, params)?.c) ?? 0;
        if (count <= MAX_POINTS) {
          const rows = all(`SELECT t, v AS a, v AS m FROM ${table} ORDER BY t`, params);
          return { resolution, bucketMs: 0, points: toPoints(rows), gaps };
        }
      }
      const width = bucketWidth(resolution, range);
      const rows = all(
        `SELECT t / ${width} * ${width} AS t, ${avg} AS a, ${max} AS m FROM ${table} GROUP BY 1 ORDER BY 1`,
        params,
      );
      return { resolution, bucketMs: width, points: toPoints(rows), gaps };
    },

    topConsumers(query: TopQuery): TopEntry[] {
      const resolution = pickResolution(query.range, clock.now());
      const raw = resolution === "raw";
      const step = nativeStep(resolution);
      const table = raw ? "process_sample" : rollupTable(resolution, false);
      const time = raw ? "ts" : "bucket";
      const window = [Math.floor(query.range.fromMs / step) * step, query.range.toMs];

      const ticks = raw
        ? num(
            one(
              "SELECT COUNT(DISTINCT ts) AS c FROM process_sample WHERE ts >= ? AND ts < ?",
              window,
            )?.c,
          )
        : num(
            one(
              `SELECT SUM(bs) AS c FROM (SELECT MAX(samples) AS bs FROM ${table}
               WHERE bucket >= ? AND bucket < ? GROUP BY bucket)`,
              window,
            )?.c,
          );
      if (ticks === null || ticks <= 0) {
        return [];
      }

      const [sum, max] = raw
        ? [
            query.metric === "energy"
              ? "COALESCE(r.energy, 0)"
              : `r.${RAW_PROCESS_COLUMN[query.metric]}`,
            query.metric === "energy" ? "0" : `r.${RAW_PROCESS_COLUMN[query.metric]}`,
          ]
        : [`r.${ROLLUP_PROCESS[query.metric][0]}`, `r.${ROLLUP_PROCESS[query.metric][1]}`];
      const key = query.groupBy === "application" ? APP_NAME : "i.name";
      // Sum members per tick first, so a group's maximum is the peak of its total.
      const rows = all(
        `WITH g AS (SELECT r.${time} AS b, ${key} AS k, MAX(NOT ${NOT_OTHER}) AS o,
                           SUM(${sum}) AS s, SUM(${max}) AS m
                    FROM ${table} r JOIN process_identity i ON i.id = r.identity_id
                    WHERE r.${time} >= ? AND r.${time} < ? GROUP BY b, k)
         SELECT k, MAX(o) AS o, SUM(s) AS s, MAX(m) AS m FROM g GROUP BY k`,
        window,
      );
      const total = rows.reduce((acc, row) => acc + (num(row.s) ?? 0), 0);
      return rows
        .filter((row) => Number(row.o) === 0)
        .map((row) => ({
          name: String(row.k),
          avg: (num(row.s) ?? 0) / ticks,
          max: query.metric === "energy" ? null : num(row.m),
          share: total > 0 ? (num(row.s) ?? 0) / total : 0,
        }))
        .sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name))
        .slice(0, query.limit);
    },

    latestSystem(): SystemSnapshot | null {
      const row = one("SELECT * FROM system_sample ORDER BY ts DESC LIMIT 1");
      if (row === undefined) {
        return null;
      }
      const onAc = num(row.on_ac);
      return {
        ts: Number(row.ts),
        cpuPct: num(row.cpu_pct),
        memUsed: num(row.mem_used),
        memPressure: num(row.mem_pressure),
        swapUsed: num(row.swap_used),
        load1: num(row.load1),
        diskFree: num(row.disk_free),
        batteryPct: num(row.battery_pct),
        onAc: onAc === null ? null : onAc !== 0,
        thermalState: num(row.thermal_state),
      };
    },

    loginItems(): LoginItem[] {
      return all(
        `SELECT label, path, kind, enabled, first_seen,
                first_seen > (SELECT MIN(ts) FROM login_item_snapshot) AS is_new
         FROM login_item_snapshot
         WHERE ts = (SELECT MAX(ts) FROM login_item_snapshot) ORDER BY label`,
        [],
      ).map((row) => ({
        label: String(row.label),
        path: String(row.path),
        kind: String(row.kind),
        enabled: Number(row.enabled) !== 0,
        firstSeen: Number(row.first_seen),
        isNew: Number(row.is_new) !== 0,
      }));
    },

    diskUsage(): DiskUsage {
      const ts = num(one("SELECT MAX(ts) AS t FROM disk_usage_snapshot")?.t);
      if (ts === null) {
        return { ts: null, previousTs: null, entries: [] };
      }
      const previousTs = num(
        one("SELECT MAX(ts) AS t FROM disk_usage_snapshot WHERE ts < ?", [ts])?.t,
      );
      const entries = all(
        `SELECT c.path, c.bytes, p.bytes AS previous FROM disk_usage_snapshot c
         LEFT JOIN disk_usage_snapshot p ON p.ts = ? AND p.path = c.path
         WHERE c.ts = ? ORDER BY c.bytes IS NULL, c.bytes DESC, c.path`,
        [previousTs, ts],
      ).map((row) => ({
        path: String(row.path),
        bytes: num(row.bytes),
        previousBytes: num(row.previous),
      }));
      return { ts, previousTs, entries };
    },

    applications(): string[] {
      return all(
        `SELECT DISTINCT ${APP_NAME} AS name FROM process_identity i WHERE ${NOT_OTHER} ORDER BY 1`,
        [],
      ).map((row) => String(row.name));
    },

    dataRange() {
      const row = one(
        `SELECT MIN(t) AS first, MAX(t) AS last FROM (
           SELECT MIN(ts) AS t FROM system_sample UNION ALL SELECT MAX(ts) FROM system_sample
           UNION ALL SELECT MIN(bucket) FROM system_rollup_1m
           UNION ALL SELECT MAX(bucket) FROM system_rollup_1m
           UNION ALL SELECT MIN(bucket) FROM system_rollup_1h
           UNION ALL SELECT MAX(bucket) FROM system_rollup_1h)`,
      );
      const first = num(row?.first);
      const last = num(row?.last);
      return first === null || last === null ? null : { firstTs: first, lastTs: last };
    },
  };
}
