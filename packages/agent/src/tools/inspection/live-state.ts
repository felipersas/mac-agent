import { z } from "zod";
import type { ProcessMetric } from "../../domain/metrics.ts";
import { formatLocal } from "../../domain/time-range.ts";
import { PROCESS_UNITS, UNITS, type Unit } from "../summarize.ts";
import { defineTool, fail } from "../tool.ts";
import { LEVEL_NOTE } from "./shared.ts";

const LIVE_MAX_AGE_MS = 10_000;

export const liveStateTool = defineTool({
  name: "live_state",
  description:
    "Current state of the Mac (CPU, memory, pressure, disk, battery, thermal) and what is " +
    'using the most CPU and memory right now. Use it for "right now" questions.',
  input: z.object({}),
  run(_input, context) {
    const now = context.clock.now();
    const snapshot = context.metrics.latestSystem();
    if (snapshot === null || now - snapshot.ts > LIVE_MAX_AGE_MS) {
      return fail(
        "no_data",
        snapshot === null
          ? "No data has been recorded yet."
          : `The newest sample is ${Math.round((now - snapshot.ts) / 1000)} seconds old: collection is paused or not running, so the current state is unknown.`,
      );
    }
    const range = { fromMs: now - 15_000, toMs: now + 1 };
    const top = (metric: ProcessMetric) =>
      context.metrics
        .topConsumers({ metric, groupBy: "application", range, limit: 5 })
        .map((entry) => ({ name: entry.name, value: PROCESS_UNITS[metric].scale(entry.avg) }));
    const scaled = (value: number | null, unit: Unit) =>
      value === null ? null : unit.scale(value);
    return {
      ok: true,
      data: {
        sampledAt: formatLocal(snapshot.ts, context.clock.timeZone()),
        ageSeconds: Math.round((now - snapshot.ts) / 1000),
        cpuPercent: scaled(snapshot.cpuPct, UNITS.systemCpu),
        memoryUsedMb: scaled(snapshot.memUsed, UNITS.memory),
        memoryPressure: snapshot.memPressure,
        swapUsedMb: scaled(snapshot.swapUsed, UNITS.memory),
        diskFreeGb: scaled(snapshot.diskFree, UNITS.gb),
        batteryPercent: snapshot.batteryPct,
        onAcPower: snapshot.onAc,
        thermalState: snapshot.thermalState,
        levels: LEVEL_NOTE,
        topCpu: top("cpu"),
        topMemory: top("memory"),
      },
    };
  },
});
