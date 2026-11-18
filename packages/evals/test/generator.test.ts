import { buildHistory, createFakeMetrics } from "@mac-agent/agent/eval-kit";
import { describe, expect, it } from "vitest";
import { generateHistory, mulberry32, sleepGaps } from "../src/generator.ts";
import { parseDuration, parseScenario, parseTime } from "../src/scenario.ts";
import { suiteScenario } from "./helpers.ts";

const GB = 1024 ** 3;

/** The fake metrics for a scenario with the given faults and distractors. */
function metricsFor(faults: unknown[], distractors: unknown[] = []) {
  const scenario = parseScenario("inline.yaml", {
    id: "inline-scenario",
    seed: 7,
    history: { days: 3, profile: "developer-laptop" },
    faults,
    distractors,
    question: "q",
    expect: { culprit: ["Acme"] },
  });
  return createFakeMetrics(buildHistory(generateHistory(scenario)));
}

const window = (start: string, duration: string) => {
  const fromMs = parseTime(start);
  return { fromMs, toMs: fromMs + parseDuration(duration) };
};

describe("generator", () => {
  it("gives the same history for the same seed", () => {
    const scenario = suiteScenario("runaway-cpu-obvious");
    const first = buildHistory(generateHistory(scenario));
    const second = buildHistory(generateHistory(scenario));
    expect(JSON.stringify(second.ticks)).toBe(JSON.stringify(first.ticks));
    const other = buildHistory(generateHistory({ ...scenario, seed: scenario.seed + 1 }));
    expect(JSON.stringify(other.ticks)).not.toBe(JSON.stringify(first.ticks));
  });

  it("is deterministic in the PRNG it builds on", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it("writes one sleep gap per night and no sample inside one", () => {
    const scenario = suiteScenario("healthy-quiet");
    const history = buildHistory(generateHistory(scenario));
    expect(history.gaps).toHaveLength(scenario.days);
    expect(history.gaps).toEqual(sleepGaps(scenario));
    for (const gap of history.gaps) {
      expect(history.ticks.some((tick) => tick.ts >= gap.start && tick.ts < gap.end)).toBe(false);
    }
    const firstGap = history.gaps[0];
    expect(firstGap).toBeDefined();
    expect(history.ticks.some((tick) => tick.ts < (firstGap?.start ?? 0))).toBe(true);
  });

  it("runaway CPU tops the CPU ranking inside its window only", () => {
    const metrics = metricsFor([
      { type: "runaway_cpu", app: "Acme Build", start: "day3 14:00", duration: "2h", cpu: 400 },
    ]);
    const top = (range: { fromMs: number; toMs: number }) =>
      metrics.topConsumers({ metric: "cpu", groupBy: "application", range, limit: 3 })[0]?.name;
    expect(top(window("day3 14:00", "2h"))).toBe("Acme Build");
    expect(top(window("day2 14:00", "2h"))).not.toBe("Acme Build");
  });

  it("memory leak grows linearly inside its window", () => {
    const metrics = metricsFor([
      {
        type: "memory_leak",
        app: "Acme Chat",
        start: "day2 13:00",
        duration: "3h",
        rate_mb_per_min: 25,
      },
    ]);
    const points = metrics.series(
      { kind: "app", application: "Acme Chat", metric: "memory" },
      window("day2 13:00", "3h"),
    ).points;
    const first = points[0]?.avg ?? 0;
    const last = points.at(-1)?.avg ?? 0;
    expect(last - first).toBeGreaterThan(4 * GB);
  });

  it("energy drain tops the energy ranking inside its window", () => {
    const metrics = metricsFor([
      { type: "energy_drain", app: "Acme Video", start: "day1 19:00", duration: "1h", energy: 60 },
    ]);
    const top = metrics.topConsumers({
      metric: "energy",
      groupBy: "application",
      range: window("day1 19:00", "1h"),
      limit: 3,
    })[0];
    expect(top?.name).toBe("Acme Video");
  });

  it("helper swarm: one app with many helper processes tops the CPU ranking", () => {
    const metrics = metricsFor([
      {
        type: "helper_swarm",
        app: "Acme Browser",
        start: "day3 11:00",
        duration: "1h",
        helpers: 8,
        cpu_each: 15,
      },
    ]);
    const range = window("day3 11:00", "1h");
    expect(
      metrics.topConsumers({ metric: "cpu", groupBy: "application", range, limit: 3 })[0]?.name,
    ).toBe("Acme Browser");
    const helpers = metrics
      .topConsumers({ metric: "cpu", groupBy: "process", range, limit: 50 })
      .filter((entry) => entry.name.startsWith("Acme Browser Helper"));
    expect(helpers).toHaveLength(8);
  });

  it("new login item is first seen inside its window", () => {
    const metrics = metricsFor([
      { type: "new_login_item", label: "com.acme.updater", start: "day2 12:00" },
    ]);
    const item = metrics.loginItems().find((entry) => entry.label === "com.acme.updater");
    expect(item?.isNew).toBe(true);
    expect(item?.firstSeen).toBe(parseTime("day2 12:00"));
  });

  it("disk growth shows as a delta on the grown path", () => {
    const metrics = metricsFor([
      { type: "disk_growth", path: "/Users/felipe/Acme", growth_gb: 12 },
    ]);
    const entry = metrics.diskUsage().entries.find((e) => e.path === "/Users/felipe/Acme");
    expect((entry?.bytes ?? 0) - (entry?.previousBytes ?? 0)).toBe(12 * GB);
  });

  it("memory pressure is high only inside its window", () => {
    const metrics = metricsFor([
      { type: "memory_pressure", start: "day3 15:00", duration: "1h", level: 2 },
    ]);
    const inside = metrics.series(
      { kind: "system", metric: "memPressure" },
      window("day3 15:00", "1h"),
    );
    expect(inside.points.every((point) => point.avg === 2)).toBe(true);
    const outside = metrics.series(
      { kind: "system", metric: "memPressure" },
      window("day3 10:00", "1h"),
    );
    expect(outside.points.every((point) => point.avg === 0)).toBe(true);
  });

  it("a heavy-but-expected distractor is present all along", () => {
    const metrics = metricsFor(
      [],
      [{ type: "heavy_but_expected", app: "Docker Desktop", cpu: 120 }],
    );
    const points = metrics.series(
      { kind: "app", application: "Docker Desktop", metric: "cpu" },
      { fromMs: parseTime("day1 00:00"), toMs: parseTime("day3 23:59") },
    ).points;
    expect(points.length).toBeGreaterThan(20);
    expect(points.every((point) => point.avg > 100)).toBe(true);
  });

  it("fault types are closed: an unknown type is rejected", () => {
    expect(() =>
      parseScenario("x.yaml", {
        id: "x",
        seed: 1,
        history: { days: 1, profile: "developer-laptop" },
        faults: [{ type: "unknown_fault", start: "day1 10:00" }],
        question: "q",
        expect: { culprit: ["x"] },
      }),
    ).toThrow(/faults\.0\.type/);
  });
});
