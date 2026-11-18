import { z } from "zod";
import type { TimeRange } from "../../domain/metrics.ts";
import { explainNoData, PROCESS_UNITS } from "../summarize.ts";
import { defineTool, describeRange, fail, rangeInput, resolveRange } from "../tool.ts";
import { processMetric, SYSTEM_METRICS } from "./shared.ts";

export const compareWindowsTool = defineTool({
  name: "compare_windows",
  description:
    "Compare two time ranges: which applications changed the most for a metric, and how " +
    'system CPU, memory and memory pressure differ. Use it for "what changed" questions, ' +
    "for example the hour before a slowdown against the hour of the slowdown.",
  input: z.object({
    baseline: rangeInput.describe("The reference period (see range formats in other tools)"),
    compared: rangeInput.describe("The period to compare against the baseline"),
    metric: processMetric,
  }),
  run(input, context) {
    const baseline = resolveRange(input.baseline, context);
    if (!baseline.ok) {
      return baseline.outcome;
    }
    const compared = resolveRange(input.compared, context);
    if (!compared.ok) {
      return compared.outcome;
    }
    const unit = PROCESS_UNITS[input.metric];
    const averages = (range: TimeRange) =>
      new Map(
        context.metrics
          .topConsumers({ metric: input.metric, groupBy: "application", range, limit: 200 })
          .map((entry) => [entry.name, entry.avg]),
      );
    const [before, after] = [averages(baseline.range), averages(compared.range)];
    if (before.size === 0 || after.size === 0) {
      const empty = before.size === 0 ? baseline.range : compared.range;
      const { gaps } = context.metrics.series({ kind: "system", metric: "cpuPct" }, empty);
      return fail(
        "no_data",
        `${before.size === 0 ? "The baseline" : "The compared range"} has no data. ` +
          explainNoData(empty, gaps, context.metrics.dataRange(), context.clock.timeZone()),
      );
    }
    const changes = [...new Set([...before.keys(), ...after.keys()])]
      .map((name) => {
        const [from, to] = [before.get(name) ?? 0, after.get(name) ?? 0];
        return {
          name,
          baseline: unit.scale(from),
          compared: unit.scale(to),
          change: unit.scale(to - from),
        };
      })
      .filter((entry) => entry.change !== 0)
      .sort((a, b) => b.change - a.change);

    const system = Object.fromEntries(
      (["cpu", "memory", "memoryPressure"] as const).map((name) => {
        const { metric, unit: systemUnit } = SYSTEM_METRICS[name];
        const average = (range: TimeRange) => {
          const { points } = context.metrics.series({ kind: "system", metric }, range);
          return points.length === 0
            ? null
            : systemUnit.scale(points.reduce((sum, point) => sum + point.avg, 0) / points.length);
        };
        return [
          name,
          {
            unit: systemUnit.label,
            baseline: average(baseline.range),
            compared: average(compared.range),
          },
        ];
      }),
    );
    return {
      ok: true,
      data: {
        metric: input.metric,
        unit: unit.label,
        baseline: describeRange(baseline.range),
        compared: describeRange(compared.range),
        largestIncreases: changes.filter((entry) => entry.change > 0).slice(0, 5),
        largestDecreases: changes
          .filter((entry) => entry.change < 0)
          .reverse()
          .slice(0, 3),
        system,
      },
    };
  },
});
