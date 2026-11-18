import { chartMetricSchema } from "@mac-agent/shared";
import { z } from "zod";
import { matchApplication } from "../applications.ts";
import { defineTool, describeRange, fail, rangeInput, resolveRange } from "../tool.ts";
import { notFound } from "./shared.ts";

export const makeChartTool = defineTool({
  name: "make_chart",
  description:
    "Show the user an interactive chart of recorded data below your answer. You declare what " +
    "to plot; the app draws it from the recorded history, so never describe values you did " +
    "not get from another tool. Omit application for a whole-machine chart.",
  input: z.object({
    title: z.string().min(1).max(120),
    metric: chartMetricSchema.describe(
      "cpu, memory and energy work for an application or the whole machine; the others are whole-machine only",
    ),
    application: z.string().min(1).optional().describe("Application name as recorded"),
    range: rangeInput,
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    let application: string | null = null;
    if (input.application !== undefined) {
      if (!["cpu", "memory", "energy"].includes(input.metric)) {
        return fail(
          "invalid_input",
          `${input.metric} is a whole-machine metric; omit application.`,
        );
      }
      application = matchApplication(context.metrics, input.application).exact;
      if (application === null) {
        return notFound(context, input.application);
      }
    }
    const chart = {
      id: context.nextChartId(),
      title: input.title,
      metric: input.metric,
      application,
      fromMs: resolved.range.fromMs,
      toMs: resolved.range.toMs,
    };
    return {
      ok: true,
      chart,
      data: {
        chartId: chart.id,
        range: describeRange(resolved.range),
        note: "The chart will be displayed to the user below your answer.",
      },
    };
  },
});
