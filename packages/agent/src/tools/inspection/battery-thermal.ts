import { z } from "zod";
import { formatLocal } from "../../domain/time-range.ts";
import { describeGaps, explainNoData, UNITS } from "../summarize.ts";
import { defineTool, describeRange, fail, rangeInput, resolveRange } from "../tool.ts";
import { LEVEL_NOTE } from "./shared.ts";

export const batteryThermalTool = defineTool({
  name: "battery_thermal_history",
  description: `Battery charge and thermal state over a time range. ${LEVEL_NOTE}`,
  input: z.object({ range: rangeInput }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const timeZone = context.clock.timeZone();
    const { range } = resolved;
    const thermal = context.metrics.series({ kind: "system", metric: "thermalState" }, range);
    const battery = context.metrics.series({ kind: "system", metric: "batteryPct" }, range);
    if (thermal.points.length === 0 && battery.points.length === 0) {
      return fail(
        "no_data",
        explainNoData(range, thermal.gaps, context.metrics.dataRange(), timeZone),
      );
    }
    const power = context.metrics.series({ kind: "system", metric: "onAc" }, range).points;
    const hot = thermal.points.filter((point) => point.max >= 1);
    return {
      ok: true,
      data: {
        range: describeRange(range),
        battery:
          battery.points.length === 0
            ? "This Mac has no battery, or none was recorded."
            : {
                startPercent: UNITS.percent.scale(battery.points[0]?.avg ?? 0),
                endPercent: UNITS.percent.scale(battery.points.at(-1)?.avg ?? 0),
                lowestPercent: UNITS.percent.scale(Math.min(...battery.points.map((p) => p.avg))),
                shareOfTimeOnAcPercent:
                  power.length === 0
                    ? null
                    : UNITS.percent.scale(
                        (100 * power.reduce((s, p) => s + p.avg, 0)) / power.length,
                      ),
              },
        thermal:
          thermal.points.length === 0
            ? "No thermal data was recorded."
            : {
                highestLevel: Math.max(...thermal.points.map((point) => point.max)),
                shareOfTimeAboveNominalPercent: UNITS.percent.scale(
                  (100 * hot.length) / thermal.points.length,
                ),
                firstAboveNominal: hot[0] === undefined ? null : formatLocal(hot[0].ts, timeZone),
              },
        gaps: describeGaps(thermal.gaps, timeZone),
      },
    };
  },
});
