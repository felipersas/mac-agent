import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFakeMetrics } from "../src/adapters/fakes/fake-metrics.ts";
import { writeFixtureDb } from "../src/adapters/fakes/fixture-db.ts";
import { buildHistory, during } from "../src/adapters/fakes/history.ts";
import { openNodeDatabase } from "../src/adapters/sql/node-driver.ts";
import { computeGaps, createSqliteMetrics } from "../src/adapters/sqlite-metrics.ts";
import { DAY_MS, HOUR_MS } from "../src/domain/resolution.ts";
import type { MetricsPort } from "../src/ports/index.ts";

const NOW = Date.UTC(2026, 10, 18, 18, 0, 0);
const GB = 1024 ** 3;
const SPIKE = { fromMs: NOW - 5 * HOUR_MS, toMs: NOW - 5 * HOUR_MS + 10 * 60_000 };
const SLEEP = { start: NOW - 14 * HOUR_MS, end: NOW - 8 * HOUR_MS, kind: "sleep" as const };

/** Four days at 30s: a browser with a helper, an editor, and a 10-minute compiler spike. */
const HISTORY = buildHistory({
  now: NOW,
  durationMs: 4 * DAY_MS,
  stepMs: 30_000,
  gaps: [SLEEP],
  processes: [
    { name: "Browser", application: "Browser", cpu: 20, mem: 2 * GB, energy: 3 },
    { name: "Browser Helper", application: "Browser", cpu: 10, mem: GB, energy: 1 },
    { name: "Editor", application: "Editor", cpu: 5, mem: GB },
    { name: "compiler", cpu: during(SPIKE.fromMs, SPIKE.toMs, 400, 0), mem: 0.5 * GB },
  ],
  loginItems: [
    {
      label: "com.old",
      path: "/a",
      kind: "user_agent",
      enabled: true,
      firstSeen: NOW - 3 * DAY_MS,
      isNew: false,
    },
    {
      label: "com.new",
      path: "/b",
      kind: "user_agent",
      enabled: true,
      firstSeen: NOW - DAY_MS,
      isNew: true,
    },
  ],
  disk: {
    ts: NOW - HOUR_MS,
    previousTs: NOW - 25 * HOUR_MS,
    entries: [
      { path: "/Users/me/Library", bytes: 40 * GB, previousBytes: 38 * GB },
      { path: "/Users/me/Documents", bytes: null, previousBytes: null },
    ],
  },
});

const SCHEMA = readFileSync(
  new URL("../../../apps/desktop/src-tauri/src/store/migrations/0001_init.sql", import.meta.url),
  "utf8",
);

function sqliteMetrics(): MetricsPort {
  const db = openNodeDatabase(":memory:");
  db.exec(SCHEMA);
  db.exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '1')");
  writeFixtureDb(db, HISTORY);
  return createSqliteMetrics(db, { now: () => NOW, timeZone: () => "UTC" });
}

const lastHour = { fromMs: NOW - HOUR_MS, toMs: NOW };
const lastDay = { fromMs: NOW - DAY_MS, toMs: NOW };
const allTime = { fromMs: NOW - 4 * DAY_MS, toMs: NOW };

describe.each([
  ["fake", () => createFakeMetrics(HISTORY)],
  ["sqlite", sqliteMetrics],
])("MetricsPort contract: %s", (_name, create) => {
  const metrics = create();

  it("ranks applications with average, maximum and share", () => {
    const top = metrics.topConsumers({
      metric: "cpu",
      groupBy: "application",
      range: lastHour,
      limit: 5,
    });
    expect(top.map((entry) => entry.name)).toEqual(["Browser", "Editor", "compiler"]);
    expect(top[0]?.avg).toBeCloseTo(30, 5);
    expect(top[0]?.max).toBeCloseTo(30, 5);
    expect(top[0]?.share).toBeCloseTo(30 / 35, 5);
  });

  it("ranks processes separately and honors the limit", () => {
    const top = metrics.topConsumers({
      metric: "memory",
      groupBy: "process",
      range: lastDay,
      limit: 2,
    });
    expect(top.map((entry) => entry.name)).toEqual(["Browser", "Browser Helper"]);
    expect(top[0]?.avg).toBeCloseTo(2 * GB, -3);
  });

  it("does not track a maximum for energy", () => {
    const top = metrics.topConsumers({
      metric: "energy",
      groupBy: "application",
      range: lastDay,
      limit: 1,
    });
    expect(top[0]).toMatchObject({ name: "Browser", max: null });
    expect(top[0]?.avg).toBeCloseTo(4, 5);
  });

  it("returns nothing for a range with no samples", () => {
    const asleep = { fromMs: SLEEP.start + HOUR_MS, toMs: SLEEP.start + 2 * HOUR_MS };
    expect(
      metrics.topConsumers({ metric: "cpu", groupBy: "application", range: asleep, limit: 5 }),
    ).toEqual([]);
    const series = metrics.series({ kind: "system", metric: "cpuPct" }, asleep);
    expect(series.points).toEqual([]);
    expect(series.gaps).toEqual([{ start: asleep.fromMs, end: asleep.toMs, kind: "sleep" }]);
  });

  it("picks the resolution by range and age, within 2000 points", () => {
    expect(metrics.series({ kind: "system", metric: "cpuPct" }, lastHour).resolution).toBe("raw");
    expect(metrics.series({ kind: "system", metric: "cpuPct" }, lastDay).resolution).toBe("minute");
    const old = { fromMs: NOW - 3 * DAY_MS, toMs: NOW - 3 * DAY_MS + HOUR_MS };
    expect(metrics.series({ kind: "system", metric: "cpuPct" }, old).resolution).toBe("minute");
    const long = metrics.series({ kind: "app", application: "Browser", metric: "cpu" }, allTime);
    expect(long.points.length).toBeGreaterThan(0);
    expect(long.points.length).toBeLessThanOrEqual(2000);
  });

  it("keeps a short spike visible in the maximum of a summarized series", () => {
    const series = metrics.series({ kind: "app", application: "compiler", metric: "cpu" }, lastDay);
    const peak = Math.max(...series.points.map((point) => point.max));
    expect(peak).toBeCloseTo(400, 5);
    const spikePoints = series.points.filter((point) => point.max > 100);
    expect(spikePoints[0]?.ts).toBeGreaterThanOrEqual(SPIKE.fromMs - series.bucketMs);
    expect(spikePoints.at(-1)?.ts).toBeLessThan(SPIKE.toMs);
  });

  it("sums an application's processes and all processes", () => {
    const app = metrics.series({ kind: "app", application: "Browser", metric: "memory" }, lastHour);
    expect(app.points[0]?.avg).toBeCloseTo(3 * GB, -3);
    const energy = metrics.series({ kind: "allProcesses", metric: "energy" }, lastHour);
    expect(energy.points[0]?.avg).toBeCloseTo(4, 5);
  });

  it("returns no points for an unknown application", () => {
    const series = metrics.series({ kind: "app", application: "Nope", metric: "cpu" }, lastHour);
    expect(series.points).toEqual([]);
  });

  it("reports the latest sample, applications and recorded range", () => {
    expect(metrics.latestSystem()?.ts).toBe(NOW);
    expect(metrics.applications()).toEqual(["Browser", "Editor", "compiler"]);
    const range = metrics.dataRange();
    expect(range?.lastTs).toBeGreaterThan(NOW - HOUR_MS - 1);
    expect(range?.firstTs).toBeLessThanOrEqual(NOW - 4 * DAY_MS + HOUR_MS);
  });

  it("reports login items and disk usage with the previous snapshot", () => {
    const items = metrics.loginItems();
    expect(items.map((item) => [item.label, item.isNew])).toEqual([
      ["com.new", true],
      ["com.old", false],
    ]);
    const disk = metrics.diskUsage();
    expect(disk.previousTs).toBe(NOW - 25 * HOUR_MS);
    expect(disk.entries).toEqual([
      { path: "/Users/me/Library", bytes: 40 * GB, previousBytes: 38 * GB },
      { path: "/Users/me/Documents", bytes: null, previousBytes: null },
    ]);
  });
});

describe("sqlite metrics", () => {
  it("refuses a schema version it does not know", () => {
    const db = openNodeDatabase(":memory:");
    db.exec(SCHEMA);
    db.exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '99')");
    expect(() => createSqliteMetrics(db, { now: () => NOW, timeZone: () => "UTC" })).toThrow(/99/);
  });

  it("cannot write", () => {
    const db = openNodeDatabase(":memory:");
    db.exec(SCHEMA);
    db.exec("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '1')");
    createSqliteMetrics(db, { now: () => NOW, timeZone: () => "UTC" });
    expect(() => db.exec("DELETE FROM system_sample")).toThrow();
  });

  it("builds gaps from the power-event log", () => {
    expect(
      computeGaps(
        [
          [10, "start"],
          [20, "sleep"],
          [30, "wake"],
          [40, "pause"],
        ],
        100,
      ),
    ).toEqual([
      { start: 20, end: 30, kind: "sleep" },
      { start: 40, end: 100, kind: "paused" },
    ]);
  });
});
