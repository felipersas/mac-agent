import { createFakeMetrics } from "../src/adapters/fakes/fake-metrics.ts";
import { createFakeClock } from "../src/adapters/fakes/fake-ports.ts";
import { buildHistory, during, type HistorySpec } from "../src/adapters/fakes/history.ts";
import { DAY_MS, HOUR_MS } from "../src/domain/resolution.ts";
import { INSPECTION_TOOLS } from "../src/tools/index.ts";
import type { AgentTool, ToolContext, ToolOutcome } from "../src/tools/tool.ts";
import { executeTool } from "../src/tools/tool.ts";

export const TZ = "America/Sao_Paulo";
/** Wednesday 2026-11-18 14:30 local. */
export const NOW = Date.UTC(2026, 10, 18, 17, 30);
export const GB = 1024 ** 3;

/** Yesterday 15:00-15:20 local: the compiler pins four cores. */
export const SLOWDOWN = {
  fromMs: Date.UTC(2026, 10, 17, 18, 0),
  toMs: Date.UTC(2026, 10, 17, 18, 20),
};
/** Asleep from 23:00 to 07:00 local last night. */
export const SLEEP = {
  start: Date.UTC(2026, 10, 18, 2, 0),
  end: Date.UTC(2026, 10, 18, 10, 0),
  kind: "sleep" as const,
};

export const SCENARIO: HistorySpec = {
  now: NOW,
  durationMs: 3 * DAY_MS,
  stepMs: 30_000,
  gaps: [SLEEP],
  processes: [
    { name: "Google Chrome", application: "Google Chrome", cpu: 20, mem: 2 * GB, energy: 3 },
    { name: "Google Chrome Helper", application: "Google Chrome", cpu: 10, mem: GB, energy: 1 },
    { name: "Visual Studio Code", application: "Visual Studio Code", cpu: 5, mem: GB, energy: 1 },
    {
      name: "rustc",
      cpu: during(SLOWDOWN.fromMs, SLOWDOWN.toMs, 400, 0),
      mem: during(SLOWDOWN.fromMs, SLOWDOWN.toMs, 3 * GB, 0),
    },
  ],
  system: (ts) => ({
    batteryPct: 80,
    onAc: true,
    thermalState: ts >= SLOWDOWN.fromMs && ts < SLOWDOWN.toMs ? 2 : 0,
  }),
  loginItems: [
    {
      label: "com.old.agent",
      path: "/Library/LaunchAgents/com.old.agent.plist",
      kind: "system_agent",
      enabled: true,
      firstSeen: NOW - 3 * DAY_MS,
      isNew: false,
    },
    {
      label: "com.new.updater",
      path: "/Users/felipe/Library/LaunchAgents/com.new.updater.plist",
      kind: "user_agent",
      enabled: true,
      firstSeen: NOW - 2 * DAY_MS,
      isNew: true,
    },
  ],
  disk: {
    ts: NOW - HOUR_MS,
    previousTs: NOW - 25 * HOUR_MS,
    entries: [
      { path: "/Users/felipe/Library", bytes: 40 * GB, previousBytes: 38 * GB },
      { path: "/Users/felipe/.cache", bytes: 8 * GB, previousBytes: null },
      { path: "/Users/felipe/Documents", bytes: null, previousBytes: null },
    ],
  },
};

export function scenarioContext(spec: HistorySpec = SCENARIO): ToolContext {
  let charts = 0;
  return {
    metrics: createFakeMetrics(buildHistory(spec)),
    clock: createFakeClock(spec.now, TZ),
    nextChartId: () => `chart_${++charts}`,
  };
}

export function tool(name: string): AgentTool {
  const found = INSPECTION_TOOLS.find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`no tool ${name}`);
  }
  return found;
}

/** Runs a tool and returns its data, failing the test on a tool error. */
export function call(
  name: string,
  input: unknown,
  context = scenarioContext(),
): Record<string, unknown> {
  const outcome = executeTool(tool(name), input, context);
  if (!outcome.ok) {
    throw new Error(`${name} failed: ${outcome.error.message}`);
  }
  return outcome.data;
}

export function callError(name: string, input: unknown, context = scenarioContext()) {
  const outcome: ToolOutcome = executeTool(tool(name), input, context);
  if (outcome.ok) {
    throw new Error(`${name} unexpectedly succeeded`);
  }
  return outcome.error;
}
