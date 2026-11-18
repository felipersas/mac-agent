import { ReducedValue, StateSchema } from "@langchain/langgraph";
import { factSchema, type Report, type RunTotals } from "@mac-agent/shared";
import * as z from "zod";
import type { TimeRange } from "../../domain/metrics.ts";
import type { NarrativeProblems } from "../../domain/reports/narrative.ts";

export const NO_REPORT_USAGE: RunTotals = {
  inputTokens: 0,
  outputTokens: 0,
  costUsd: null,
  modelCalls: 0,
};

/** Sums usage; the cost stays unknown only while no call had a known price. */
export function addTotals(a: RunTotals, b: RunTotals): RunTotals {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    modelCalls: a.modelCalls + b.modelCalls,
    costUsd: b.costUsd === null ? a.costUsd : (a.costUsd ?? 0) + b.costUsd,
  };
}

export const ReportState = new StateSchema({
  range: z.custom<TimeRange>(),
  kind: z.custom<Report["kind"]>().default("manual"),
  /** Every figure the report may show, computed by `collect`. */
  facts: z.array(factSchema).default(() => []),
  /** The narrative with `{{fact:id}}` placeholders, not yet rendered. */
  draft: z.string().default(""),
  /** What `validate` found wrong with the draft. */
  problems: z.custom<NarrativeProblems>().nullable().default(null),
  /** Drafts the model has written. */
  attempts: z.number().default(0),
  writtenByModel: z.boolean().default(false),
  usage: new ReducedValue(
    z.custom<RunTotals>().default(() => NO_REPORT_USAGE),
    {
      reducer: addTotals,
    },
  ),
  report: z.custom<Report>().nullable().default(null),
});

export type ReportStateType = typeof ReportState.State;
