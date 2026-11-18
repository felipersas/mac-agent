import { z } from "zod";
import type { SeriesTarget, SystemMetric, TimeRange } from "../../domain/metrics.ts";
import { matchApplication } from "../applications.ts";
import { explainNoData, summarizeSeries, UNITS, type Unit } from "../summarize.ts";
import { fail, type ToolContext, type ToolOutcome } from "../tool.ts";

export const processMetric = z
  .enum(["cpu", "memory", "energy"])
  .describe("cpu (percent of one core), memory (resident bytes) or energy (impact score)");

export const RESOLUTION_LABELS = {
  raw: "individual samples",
  minute: "1-minute summaries",
  hour: "1-hour summaries",
} as const;

export const SYSTEM_METRICS = {
  cpu: { metric: "cpuPct", unit: UNITS.systemCpu },
  memory: { metric: "memUsed", unit: UNITS.memory },
  memoryPressure: { metric: "memPressure", unit: UNITS.level },
  swap: { metric: "swapUsed", unit: UNITS.memory },
  load: { metric: "load1", unit: UNITS.load },
  diskFree: { metric: "diskFree", unit: UNITS.gb },
  battery: { metric: "batteryPct", unit: UNITS.percent },
  thermal: { metric: "thermalState", unit: UNITS.level },
} satisfies Record<string, { metric: SystemMetric; unit: Unit }>;

export const LEVEL_NOTE =
  "memoryPressure: 0 normal, 1 warning, 2 critical. thermal: 0 nominal, 1 fair, 2 serious, 3 critical.";

export function notFound(context: ToolContext, application: string): ToolOutcome {
  const { close } = matchApplication(context.metrics, application);
  return fail(
    "not_found",
    `No application named "${application}" appears in the recorded history.` +
      (close.length > 0 ? " Did you mean one of the suggestions?" : ""),
    close,
  );
}

/** Summary of one series, or the structured reason there is nothing to summarize. */
export function history(target: SeriesTarget, range: TimeRange, unit: Unit, context: ToolContext) {
  const timeZone = context.clock.timeZone();
  const series = context.metrics.series(target, range);
  if (series.points.length === 0) {
    return {
      ok: false as const,
      outcome: fail(
        "no_data",
        explainNoData(range, series.gaps, context.metrics.dataRange(), timeZone),
      ),
    };
  }
  return { ok: true as const, summary: summarizeSeries(series, timeZone, unit), series };
}
