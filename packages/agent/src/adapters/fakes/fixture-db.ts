import type { SqlDriver, SqlValue } from "../sql/driver.ts";
import type { History, Tick } from "./history.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const RAW_RETENTION_MS = 48 * HOUR_MS;
const MINUTE_RETENTION_MS = 30 * 24 * HOUR_MS;

const SYSTEM_COLUMNS = [
  ["cpu_pct", "cpuPct"],
  ["mem_used", "memUsed"],
  ["mem_pressure", "memPressure"],
  ["swap_used", "swapUsed"],
  ["load1", "load1"],
  ["disk_free", "diskFree"],
  ["battery_pct", "batteryPct"],
  ["on_ac", "onAc"],
  ["thermal_state", "thermalState"],
] as const;

const GAP_EVENTS = {
  sleep: ["sleep", "wake"],
  paused: ["pause", "resume"],
  stopped: ["stop", "start"],
} as const;

function numeric(value: number | boolean | null): number | null {
  return typeof value === "boolean" ? Number(value) : value;
}

function insert(db: SqlDriver, table: string, row: Record<string, SqlValue>): void {
  const columns = Object.keys(row);
  db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
  ).run(...Object.values(row));
}

function groupBy<T>(items: readonly T[], key: (item: T) => number): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group === undefined) {
      groups.set(k, [item]);
    } else {
      group.push(item);
    }
  }
  return groups;
}

/**
 * Writes a history into a database that already has the real `metrics.db`
 * schema, the way the collector would have left it: raw samples for 48 hours,
 * 1-minute rollups for 30 days, 1-hour rollups for everything.
 */
export function writeFixtureDb(db: SqlDriver, history: History): void {
  db.transaction(() => {
    const identities = new Map<string, number>();
    const identityOf = (name: string, application: string | null): number => {
      const known = identities.get(name);
      if (known !== undefined) {
        return known;
      }
      const id = identities.size + 1;
      identities.set(name, id);
      insert(db, "process_identity", {
        id,
        exe_path:
          application === null
            ? `/usr/local/bin/${name}`
            : `/Applications/${application}.app/Contents/MacOS/${name}`,
        name,
        bundle_id: null,
        app_group: application,
      });
      return id;
    };

    for (const tick of history.ticks) {
      if (tick.ts < history.now - RAW_RETENTION_MS) {
        continue;
      }
      const system: Record<string, SqlValue> = { ts: tick.ts };
      for (const [column, key] of SYSTEM_COLUMNS) {
        system[column] = numeric(tick.system[key]);
      }
      insert(db, "system_sample", system);
      for (const process of tick.processes) {
        insert(db, "process_sample", {
          ts: tick.ts,
          identity_id: identityOf(process.name, process.application),
          cpu_pct: process.cpu,
          mem_bytes: Math.round(process.mem),
          energy: process.energy,
          threads: null,
        });
      }
    }

    const rollup = (suffix: "1m" | "1h", width: number, ticks: readonly Tick[]) => {
      for (const [bucket, members] of groupBy(ticks, (t) => Math.floor(t.ts / width) * width)) {
        const system: Record<string, SqlValue> = { bucket, samples: members.length };
        for (const [column, key] of SYSTEM_COLUMNS) {
          const values = members.flatMap((tick) => {
            const value = numeric(tick.system[key]);
            return value === null ? [] : [value];
          });
          const has = values.length > 0;
          system[`${column}_avg`] = has ? values.reduce((a, b) => a + b, 0) / values.length : null;
          system[`${column}_max`] = has ? Math.max(...values) : null;
        }
        insert(db, `system_rollup_${suffix}`, system);

        const byProcess = new Map<number, { cpu: number[]; mem: number[]; energy: number }>();
        for (const tick of members) {
          for (const process of tick.processes) {
            const id = identityOf(process.name, process.application);
            const entry = byProcess.get(id) ?? { cpu: [], mem: [], energy: 0 };
            entry.cpu.push(process.cpu);
            entry.mem.push(process.mem);
            entry.energy += process.energy ?? 0;
            byProcess.set(id, entry);
          }
        }
        for (const [id, entry] of byProcess) {
          const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
          insert(db, `process_rollup_${suffix}`, {
            bucket,
            identity_id: id,
            cpu_avg: mean(entry.cpu),
            cpu_max: Math.max(...entry.cpu),
            mem_avg: mean(entry.mem),
            mem_max: Math.round(Math.max(...entry.mem)),
            energy_sum: entry.energy,
            samples: entry.cpu.length,
          });
        }
      }
    };
    rollup(
      "1m",
      MINUTE_MS,
      history.ticks.filter((tick) => tick.ts >= history.now - MINUTE_RETENTION_MS),
    );
    rollup("1h", HOUR_MS, history.ticks);

    const firstTick = history.ticks[0];
    if (firstTick !== undefined) {
      insert(db, "power_event", { ts: firstTick.ts, kind: "start" });
    }
    for (const gap of history.gaps) {
      const [begin, end] = GAP_EVENTS[gap.kind];
      insert(db, "power_event", { ts: gap.start, kind: begin });
      insert(db, "power_event", { ts: gap.end, kind: end });
    }

    const firstSeen = Math.min(...history.loginItems.map((item) => item.firstSeen), history.now);
    for (const ts of [firstSeen, history.now]) {
      for (const item of history.loginItems) {
        if (item.firstSeen <= ts) {
          insert(db, "login_item_snapshot", {
            ts,
            label: item.label,
            path: item.path,
            kind: item.kind,
            enabled: Number(item.enabled),
            first_seen: item.firstSeen,
          });
        }
      }
    }

    const { disk } = history;
    if (disk.ts !== null) {
      for (const entry of disk.entries) {
        if (disk.previousTs !== null) {
          insert(db, "disk_usage_snapshot", {
            ts: disk.previousTs,
            path: entry.path,
            bytes: entry.previousBytes,
          });
        }
        insert(db, "disk_usage_snapshot", { ts: disk.ts, path: entry.path, bytes: entry.bytes });
      }
    }
  });
}
