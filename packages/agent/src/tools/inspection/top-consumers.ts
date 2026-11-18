import { z } from "zod";
import { pickResolution } from "../../domain/resolution.ts";
import { explainNoData, PROCESS_UNITS } from "../summarize.ts";
import { defineTool, describeRange, fail, rangeInput, resolveRange } from "../tool.ts";
import { processMetric, RESOLUTION_LABELS } from "./shared.ts";

export const topConsumersTool = defineTool({
  name: "top_consumers",
  description:
    "Rank the applications (or individual processes) that used the most CPU, memory or energy " +
    "over a time range, with average, maximum and share of the total. Start here for " +
    '"what was heavy" questions.',
  input: z.object({
    range: rangeInput,
    metric: processMetric,
    groupBy: z.enum(["application", "process"]).default("application"),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const { range } = resolved;
    const entries = context.metrics.topConsumers({ ...input, range });
    if (entries.length === 0) {
      const { gaps } = context.metrics.series({ kind: "system", metric: "cpuPct" }, range);
      return fail(
        "no_data",
        explainNoData(range, gaps, context.metrics.dataRange(), context.clock.timeZone()),
      );
    }
    const unit = PROCESS_UNITS[input.metric];
    return {
      ok: true,
      data: {
        range: describeRange(range),
        resolution: RESOLUTION_LABELS[pickResolution(range, context.clock.now())],
        metric: input.metric,
        unit: unit.label,
        entries: entries.map((entry) => ({
          name: entry.name,
          average: unit.scale(entry.avg),
          ...(entry.max === null ? {} : { maximum: unit.scale(entry.max) }),
          sharePercent: Math.round(entry.share * 1000) / 10,
        })),
      },
    };
  },
});
