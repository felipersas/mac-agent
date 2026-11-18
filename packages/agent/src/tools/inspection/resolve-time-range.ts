import { z } from "zod";
import { defineTool, describeRange, rangeInput, resolveRange } from "../tool.ts";

export const resolveTimeRangeTool = defineTool({
  name: "resolve_time_range",
  description:
    "Turn a time expression into exact local start and end times. Use it when the user's " +
    "wording is vague and you want to state the exact period; other tools resolve ranges themselves.",
  input: z.object({ range: rangeInput }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    return resolved.ok
      ? { ok: true, data: { range: describeRange(resolved.range) } }
      : resolved.outcome;
  },
});
