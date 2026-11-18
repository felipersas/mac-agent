import { z } from "zod";
import { matchApplication } from "../applications.ts";
import { PROCESS_UNITS } from "../summarize.ts";
import { defineTool, describeRange, rangeInput, resolveRange } from "../tool.ts";
import { history, notFound, processMetric } from "./shared.ts";

export const processHistoryTool = defineTool({
  name: "process_history",
  description:
    "History of one application over a time range: average, minimum, maximum, notable peaks " +
    "with start time and duration, and periods without data.",
  input: z.object({
    application: z.string().min(1).describe("Application name as recorded"),
    metric: processMetric,
    range: rangeInput,
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const { exact } = matchApplication(context.metrics, input.application);
    if (exact === null) {
      return notFound(context, input.application);
    }
    const result = history(
      { kind: "app", application: exact, metric: input.metric },
      resolved.range,
      PROCESS_UNITS[input.metric],
      context,
    );
    if (!result.ok) {
      return result.outcome;
    }
    return {
      ok: true,
      data: {
        application: exact,
        metric: input.metric,
        range: describeRange(resolved.range),
        ...result.summary,
      },
    };
  },
});
