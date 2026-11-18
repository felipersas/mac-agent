import { describe, expect, it } from "vitest";
import { createFakeMetrics } from "../../adapters/fakes/fake-metrics.ts";
import { buildHistory, during, type HistorySpec } from "../../adapters/fakes/history.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../resolution.ts";
import { detectAnomalies } from "./detectors.ts";

const NOW = Date.UTC(2026, 10, 18, 17, 30);
const GB = 1024 ** 3;
const MB = 1024 ** 2;

const BASE: HistorySpec = {
  now: NOW,
  durationMs: 3 * DAY_MS,
  stepMs: 30_000,
  processes: [
    { name: "Browser", application: "Browser", cpu: 20, mem: 2 * GB, energy: 3 },
    { name: "Editor", application: "Editor", cpu: 5, mem: GB, energy: 1 },
  ],
};

function detect(patch: Partial<HistorySpec>) {
  const found = detectAnomalies(createFakeMetrics(buildHistory({ ...BASE, ...patch })), NOW);
  return found.map((candidate) => `${candidate.kind}:${candidate.subject}`);
}

const last = (ms: number) => [NOW - ms, NOW + 1] as const;

describe("detectors", () => {
  it("finds nothing on a healthy history", () => {
    expect(detect({})).toEqual([]);
  });

  it("flags an application holding a core for ten minutes, with its peak", () => {
    const processes = [
      ...BASE.processes,
      { name: "rustc", cpu: during(...last(12 * MINUTE_MS), 250, 0), mem: GB },
    ];
    const found = detectAnomalies(createFakeMetrics(buildHistory({ ...BASE, processes })), NOW);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      kind: "sustainedCpu",
      subject: "rustc",
      severity: "critical",
      detail: { averagePct: 250, peakPct: 250 },
    });
    expect(found[0]?.summary).toBe("rustc has averaged 250% of a core for 10 minutes.");
  });

  it("ignores a brief spike, however high", () => {
    const processes = [
      ...BASE.processes,
      { name: "rustc", cpu: during(...last(2 * MINUTE_MS), 800, 0), mem: GB },
    ];
    expect(detect({ processes })).toEqual([]);
  });

  it("flags memory that grows steadily, with its rate, but not memory that churns", () => {
    const start = NOW - 40 * MINUTE_MS;
    const leak = (ts: number) => GB + Math.max(0, ts - start) * ((30 * MB) / MINUTE_MS);
    const churn = (ts: number) => 2 * GB + (Math.floor(ts / (5 * MINUTE_MS)) % 2) * GB;
    const processes = [
      ...BASE.processes,
      { name: "Leaky", application: "Leaky", cpu: 2, mem: leak },
      { name: "Churner", application: "Churner", cpu: 2, mem: churn },
    ];
    const found = detectAnomalies(createFakeMetrics(buildHistory({ ...BASE, processes })), NOW);
    expect(found.map((candidate) => candidate.subject)).toEqual(["Leaky"]);
    expect(found[0]?.detail.mbPerMin).toBeCloseTo(30, 0);
  });

  it("flags sustained memory pressure with growing swap, not pressure alone", () => {
    const pressured = (ts: number) => (ts >= NOW - 6 * MINUTE_MS ? 2 : 0);
    expect(
      detect({
        system: (ts) => ({
          memPressure: pressured(ts),
          swapUsed: Math.max(0, ts - (NOW - HOUR_MS)) * 1000,
        }),
      }),
    ).toEqual(["memoryPressure:system"]);
    expect(detect({ system: (ts) => ({ memPressure: pressured(ts), swapUsed: GB }) })).toEqual([]);
  });

  it("flags a fast drop in free disk space", () => {
    expect(
      detect({ system: (ts) => ({ diskFree: ts >= NOW - 30 * MINUTE_MS ? 40 * GB : 48 * GB }) }),
    ).toEqual(["diskDrop:system"]);
    expect(
      detect({ system: (ts) => ({ diskFree: ts >= NOW - 30 * MINUTE_MS ? 46 * GB : 48 * GB }) }),
    ).toEqual([]);
  });

  it("flags a fast battery drain only while unplugged", () => {
    const draining = (ts: number) => 80 - Math.max(0, ts - (NOW - 30 * MINUTE_MS)) * (30 / HOUR_MS);
    const found = detectAnomalies(
      createFakeMetrics(
        buildHistory({ ...BASE, system: (ts) => ({ batteryPct: draining(ts), onAc: false }) }),
      ),
      NOW,
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "energyDrain", detail: { topEnergyApp: "Browser" } });
    expect(found[0]?.detail.pctPerHour).toBeCloseTo(30, 0);
    expect(detect({ system: (ts) => ({ batteryPct: draining(ts), onAc: true }) })).toEqual([]);
  });

  it("flags throttling heat that lasts, not a warm moment", () => {
    expect(
      detect({ system: (ts) => ({ thermalState: ts >= NOW - 6 * MINUTE_MS ? 2 : 0 }) }),
    ).toEqual(["thermalThrottle:system"]);
    expect(
      detect({ system: (ts) => ({ thermalState: ts >= NOW - 2 * MINUTE_MS ? 3 : 0 }) }),
    ).toEqual([]);
  });

  it("flags a heavy application never seen before, once there is older history", () => {
    const fresh = {
      name: "Miner",
      application: "Miner",
      cpu: during(...last(15 * MINUTE_MS), 60, 0),
      mem: GB,
    };
    // The fake reports an app only when it has samples, so start it recently.
    const processes = [...BASE.processes];
    const history = buildHistory({ ...BASE, processes });
    const recent = buildHistory({ ...BASE, durationMs: 15 * MINUTE_MS, processes: [fresh] });
    const merged = {
      ...history,
      ticks: history.ticks.map((tick) => {
        const extra = recent.ticks.find((candidate) => candidate.ts === tick.ts);
        return extra === undefined
          ? tick
          : { ...tick, processes: [...tick.processes, ...extra.processes] };
      }),
    };
    const found = detectAnomalies(createFakeMetrics(merged), NOW).map(
      (c) => `${c.kind}:${c.subject}`,
    );
    expect(found).toEqual(["newHeavyApp:Miner"]);

    // With only a few hours of history, everything would look new: stay quiet.
    const young = buildHistory({
      ...BASE,
      durationMs: 2 * HOUR_MS,
      processes: [...BASE.processes, fresh],
    });
    expect(detectAnomalies(createFakeMetrics(young), NOW)).toEqual([]);
  });

  it("flags a login item added in the last day", () => {
    const item = (label: string, age: number, isNew: boolean) => ({
      label,
      path: `/Library/LaunchAgents/${label}.plist`,
      kind: "user_agent",
      enabled: true,
      firstSeen: NOW - age,
      isNew,
    });
    expect(
      detect({
        loginItems: [
          item("com.old", 3 * DAY_MS, false),
          item("com.new", HOUR_MS, true),
          item("com.week", 5 * DAY_MS, true),
        ],
      }),
    ).toEqual(["newLoginItem:com.new"]);
  });

  it("keeps working when one source fails", () => {
    const metrics = createFakeMetrics(
      buildHistory({ ...BASE, system: () => ({ thermalState: 3 }) }),
    );
    const broken = {
      ...metrics,
      loginItems: () => {
        throw new Error("no access");
      },
    };
    expect(detectAnomalies(broken, NOW).map((c) => c.kind)).toEqual(["thermalThrottle"]);
  });
});
