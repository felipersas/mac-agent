import { describe, expect, it } from "vitest";
import { DAY_MS } from "../src/domain/resolution.ts";
import { INSPECTION_TOOLS } from "../src/tools/index.ts";
import { capResult, executeTool, MAX_RESULT_CHARS } from "../src/tools/tool.ts";
import { call, callError, GB, NOW, SCENARIO, scenarioContext, tool } from "./scenario.ts";

describe("resolve_time_range and find_application", () => {
  it("states the exact local bounds", () => {
    expect(call("resolve_time_range", { range: "yesterday 15:00-16:00" })).toEqual({
      range: { from: "2026-11-17 15:00", to: "2026-11-17 16:00", timeZone: "America/Sao_Paulo" },
    });
    expect(callError("resolve_time_range", { range: "a while back" }).code).toBe("invalid_range");
  });

  it("finds an application by an approximate name", () => {
    expect(call("find_application", { query: "chrome" }).application).toBe("Google Chrome");
    expect(call("find_application", { query: "visual studio code" }).application).toBe(
      "Visual Studio Code",
    );
  });

  it("lists close matches when nothing matches", () => {
    const error = callError("find_application", { query: "Gogle Chrme" });
    expect(error.code).toBe("not_found");
    expect(error.suggestions).toContain("Google Chrome");
  });
});

describe("top_consumers and live_state", () => {
  it("ranks the slowdown hour with average, maximum and share", () => {
    const data = call("top_consumers", { range: "yesterday 15:00-16:00", metric: "cpu" });
    expect(data.range).toMatchObject({ from: "2026-11-17 15:00", to: "2026-11-17 16:00" });
    expect(data.resolution).toBe("individual samples");
    const entries = data.entries as {
      name: string;
      average: number;
      maximum: number;
      sharePercent: number;
    }[];
    expect(entries.map((entry) => entry.name)).toEqual([
      "rustc",
      "Google Chrome",
      "Visual Studio Code",
    ]);
    expect(entries[0]).toMatchObject({ maximum: 400 });
    expect(entries[0]?.average).toBeCloseTo(400 / 3, 0);
    expect(entries.reduce((sum, entry) => sum + entry.sharePercent, 0)).toBeCloseTo(100, 0);
  });

  it("reports memory in MB and energy without a maximum", () => {
    const memory = call("top_consumers", { range: "last hour", metric: "memory", limit: 1 });
    expect(memory.entries).toEqual([
      { name: "Google Chrome", average: 3072, maximum: 3072, sharePercent: 75 },
    ]);
    const energy = call("top_consumers", { range: "last hour", metric: "energy", limit: 1 });
    expect((energy.entries as object[])[0]).not.toHaveProperty("maximum");
  });

  it("says the Mac was asleep instead of returning zeros", () => {
    const error = callError("top_consumers", { range: "today 01:00-05:00", metric: "cpu" });
    expect(error.code).toBe("no_data");
    expect(error.message).toMatch(/asleep/);
  });

  it("says no data exists before recording started", () => {
    const error = callError("top_consumers", { range: "2026-10-01", metric: "cpu" });
    expect(error.message).toMatch(/recording started on 2026-11-15/);
  });

  it("returns live values no older than 10 seconds", () => {
    const data = call("live_state", {});
    expect(data.ageSeconds).toBeLessThanOrEqual(10);
    expect(data).toMatchObject({ batteryPercent: 80, onAcPower: true, thermalState: 0 });
    expect((data.topCpu as { name: string }[])[0]?.name).toBe("Google Chrome");
  });

  it("refuses to present a stale sample as current", () => {
    const context = scenarioContext();
    (context.clock as unknown as { advance(ms: number): void }).advance(60_000);
    expect(callError("live_state", {}, context).message).toMatch(/60 seconds old/);
  });
});

describe("process_history and system_history", () => {
  it("identifies a spike with start, duration and peak", () => {
    const data = call("process_history", {
      application: "rustc",
      metric: "cpu",
      range: "yesterday",
    });
    expect(data.maximum).toBe(400);
    expect(data.peaks).toEqual([{ start: "2026-11-17 15:00", durationSeconds: 1200, peak: 400 }]);
    expect(data.resolution).toMatch(/1-minute/);
  });

  it("reports the sleep gap inside a range", () => {
    const data = call("system_history", { metric: "cpu", range: "last 24 hours" });
    expect(data.gaps).toEqual([
      { reason: "the Mac was asleep", from: "2026-11-17 23:00", to: "2026-11-18 07:00" },
    ]);
    // 35% of one core over 8 cores, plus 20 minutes of the compiler.
    expect(data.average).toBeCloseTo(5.4, 1);
  });

  it("returns not found with suggestions for an unknown application", () => {
    const error = callError("process_history", {
      application: "Gogle Chrme",
      metric: "cpu",
      range: "today",
    });
    expect(error.code).toBe("not_found");
    expect(error.suggestions).toContain("Google Chrome");
  });

  it("summarizes 30 days within the size limit and names the resolution", () => {
    const context = scenarioContext({ ...SCENARIO, durationMs: 30 * DAY_MS, stepMs: 300_000 });
    const data = call("system_history", { metric: "memory", range: "last 30 days" }, context);
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(MAX_RESULT_CHARS);
    expect(data.resolution).toMatch(/1-hour summaries/);
    expect((data.samples as unknown[]).length).toBeLessThanOrEqual(8);
  });
});

describe("compare_windows", () => {
  it("ranks what increased between the hour before and the slowdown hour", () => {
    const data = call("compare_windows", {
      baseline: "yesterday 14:00-15:00",
      compared: "yesterday 15:00-16:00",
      metric: "cpu",
    });
    const increases = data.largestIncreases as { name: string; baseline: number; change: number }[];
    expect(increases).toHaveLength(1);
    expect(increases[0]).toMatchObject({ name: "rustc", baseline: 0 });
    expect(increases[0]?.change).toBeCloseTo(133.3, 0);
    const system = data.system as Record<string, { baseline: number; compared: number }>;
    expect(system.cpu?.compared).toBeGreaterThan(system.cpu?.baseline ?? 0);
  });

  it("explains which window has no data", () => {
    const error = callError("compare_windows", {
      baseline: "today 02:00-03:00",
      compared: "last hour",
      metric: "cpu",
    });
    expect(error.message).toMatch(/baseline has no data.*asleep/);
  });
});

describe("snapshots", () => {
  it("lists exactly the login items first seen in the window", () => {
    const recent = call("login_items", { newWithinDays: 7 });
    expect(recent.total).toBe(2);
    expect(recent.items).toEqual([
      expect.objectContaining({ label: "com.new.updater", firstSeen: "2026-11-16 14:30" }),
    ]);
    expect(call("login_items", { newWithinDays: 1 }).items).toEqual([]);
    expect((call("login_items", {}).items as unknown[]).length).toBe(2);
  });

  it("reports folder sizes, change and folders without access", () => {
    const data = call("disk_usage", {});
    expect(data.folders).toEqual([
      { path: "/Users/felipe/Library", size: 40, change: 2 },
      { path: "/Users/felipe/.cache", size: 8, change: null },
      { path: "/Users/felipe/Documents", noAccess: true },
    ]);
    expect(data.previousSnapshotAt).toBe("2026-11-17 13:30");
  });

  it("reports battery and thermal history", () => {
    const data = call("battery_thermal_history", { range: "yesterday" });
    expect(data.battery).toMatchObject({
      startPercent: 80,
      lowestPercent: 80,
      shareOfTimeOnAcPercent: 100,
    });
    expect(data.thermal).toMatchObject({ highestLevel: 2, firstAboveNominal: "2026-11-17 15:00" });
  });
});

describe("make_chart", () => {
  it("returns a chart spec with no values in it", () => {
    const context = scenarioContext();
    const outcome = executeTool(
      tool("make_chart"),
      {
        title: "Chrome memory yesterday",
        metric: "memory",
        application: "chrome",
        range: "yesterday",
      },
      context,
    );
    expect(outcome).toMatchObject({
      ok: true,
      chart: { id: "chart_1", metric: "memory", application: "Google Chrome" },
      data: { chartId: "chart_1" },
    });
  });

  it("rejects invalid specs with a structured error", () => {
    expect(callError("make_chart", { title: "x", metric: "vibes", range: "today" }).code).toBe(
      "invalid_input",
    );
    expect(
      callError("make_chart", {
        title: "x",
        metric: "battery",
        application: "rustc",
        range: "today",
      }).code,
    ).toBe("invalid_input");
    expect(
      callError("make_chart", { title: "x", metric: "cpu", application: "nope", range: "today" })
        .code,
    ).toBe("not_found");
    expect(callError("make_chart", { title: "x", metric: "cpu", range: "someday" }).code).toBe(
      "invalid_range",
    );
  });
});

describe("every tool", () => {
  it("has a description and rejects garbage input without throwing", () => {
    for (const candidate of INSPECTION_TOOLS) {
      expect(candidate.description.length).toBeGreaterThan(40);
      const outcome = executeTool(
        candidate,
        { range: 42, metric: [], application: {} },
        scenarioContext(),
      );
      if (!outcome.ok) {
        expect(outcome.error.code).toBe("invalid_input");
      }
    }
  });

  it("turns a crashing port into a structured error", () => {
    const context = scenarioContext();
    const broken = {
      ...context,
      metrics: {
        ...context.metrics,
        diskUsage: () => {
          throw new Error("disk on fire");
        },
      },
    };
    expect(callError("disk_usage", {}, broken)).toMatchObject({
      code: "internal",
      message: expect.stringContaining("disk on fire"),
    });
  });

  it("stays within the size limit over large histories", () => {
    const names = Array.from(
      { length: 60 },
      (_, index) => `Application With A Rather Long Name ${index}`,
    );
    const context = scenarioContext({
      ...SCENARIO,
      durationMs: DAY_MS,
      stepMs: 300_000,
      processes: names.map((name, index) => ({
        name,
        application: name,
        cpu: index + 1,
        mem: (index + 1) * 1e8,
      })),
      loginItems: names.map((name) => ({
        label: name,
        path: `/Library/LaunchAgents/${name}.plist`,
        kind: "user_agent",
        enabled: true,
        firstSeen: NOW - 1000,
        isNew: true,
      })),
      disk: {
        ts: NOW,
        previousTs: null,
        entries: names.map((name) => ({
          path: `/Users/felipe/${name}`,
          bytes: GB,
          previousBytes: null,
        })),
      },
    });
    const inputs: Record<string, unknown> = {
      top_consumers: { range: "last 24 hours", metric: "cpu", limit: 10 },
      compare_windows: { baseline: "last 24 hours", compared: "last 2 hours", metric: "memory" },
      login_items: {},
      disk_usage: { limit: 20 },
      process_history: { application: names[3], metric: "cpu", range: "last 24 hours" },
      system_history: { metric: "cpu", range: "last 24 hours" },
      live_state: {},
    };
    for (const [name, input] of Object.entries(inputs)) {
      const outcome = executeTool(tool(name), input, context);
      expect(outcome.ok, name).toBe(true);
      expect(JSON.stringify(outcome.ok ? outcome.data : {}).length, name).toBeLessThanOrEqual(
        MAX_RESULT_CHARS,
      );
    }
    const loginItems = call("login_items", {}, context);
    expect(loginItems.truncated).toMatch(/shortened/);
  });
});

describe("capResult", () => {
  it("leaves small results alone and shortens the longest list otherwise", () => {
    expect(capResult({ a: [1, 2, 3] })).toEqual({ a: [1, 2, 3] });
    const big = {
      keep: "x",
      items: Array.from({ length: 400 }, (_, i) => ({ i, text: "some text" })),
      few: [1, 2],
    };
    const capped = capResult(big, 500);
    expect(JSON.stringify(capped).length).toBeLessThanOrEqual(500);
    expect(capped).toMatchObject({ keep: "x", few: [1, 2] });
    expect((capped.items as unknown[]).length).toBeLessThan(400);
    expect(big.items).toHaveLength(400);
  });

  it("gives up cleanly when nothing can shrink", () => {
    expect(capResult({ text: "y".repeat(5000) }, 100)).toEqual({
      truncated: expect.stringMatching(/too large/),
    });
  });
});
