import { z } from "zod";
import { defineTool, describeRange, rangeInput, resolveRange } from "../tool.ts";
import { history, LEVEL_NOTE, SYSTEM_METRICS } from "./shared.ts";

export const systemHistoryTool = defineTool({
  name: "system_history",
  description:
    "History of a whole-machine metric over a time range, with notable peaks and periods " +
    `without data. ${LEVEL_NOTE}`,
  input: z.object({
    metric: z.enum(["cpu", "memory", "memoryPressure", "swap", "load", "diskFree"]),
    range: rangeInput,
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const { metric, unit } = SYSTEM_METRICS[input.metric];
    const result = history({ kind: "system", metric }, resolved.range, unit, context);
    if (!result.ok) {
      return result.outcome;
    }
    return {
      ok: true,
      data: { metric: input.metric, range: describeRange(resolved.range), ...result.summary },
    };
  },
});
