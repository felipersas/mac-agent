import { ReducedValue, StateSchema } from "@langchain/langgraph";
import {
  type Aspect,
  type AspectStatus,
  answerSchema,
  aspectSchema,
  type Conclusion,
  type Finding,
  findingSchema,
  investigationSchema,
} from "@mac-agent/shared";
import * as z from "zod";
import { type BudgetUsed, NO_USAGE } from "../../domain/budget.ts";

const findingKey = (finding: Finding) =>
  `${finding.aspect}|${finding.claim.toLowerCase().replace(/\s+/g, " ").trim()}`;

/** Appends findings, keeping one of each: parallel branches and rounds may repeat. */
export function mergeFindings(current: readonly Finding[], added: readonly Finding[]): Finding[] {
  const seen = new Set(current.map(findingKey));
  const merged = [...current];
  for (const finding of added) {
    if (!seen.has(findingKey(finding))) {
      seen.add(findingKey(finding));
      merged.push(finding);
    }
  }
  return merged;
}

export const addUsage = (a: BudgetUsed, b: BudgetUsed): BudgetUsed => ({
  modelCalls: a.modelCalls + b.modelCalls,
  toolCalls: a.toolCalls + b.toolCalls,
  tokens: a.tokens + b.tokens,
});

/**
 * The channels parallel branches write to. Each has a reducer, because
 * several branches update them in the same step: that is what makes the
 * fan-in work. The worker subgraph declares the same channels, so what a
 * worker returns flows into the investigation's state.
 */
export const fanIn = {
  findings: new ReducedValue(
    z.array(findingSchema).default(() => []),
    { reducer: mergeFindings },
  ),
  aspectStatus: new ReducedValue(
    z.record(z.string(), z.custom<AspectStatus>()).default(() => ({})),
    { reducer: (current, update: Record<string, AspectStatus>) => ({ ...current, ...update }) },
  ),
  used: new ReducedValue(
    z.custom<BudgetUsed>().default(() => NO_USAGE),
    { reducer: addUsage },
  ),
};

export const InvestigationState = new StateSchema({
  question: z.string().default(""),
  focus: z.string().default(""),
  plan: z.array(aspectSchema).default(() => []),
  ...fanIn,
  round: z.number().default(0),
  conclusion: z.custom<Conclusion>().nullable().default(null),
  /** An aspect synthesis asked to examine before concluding. */
  followup: z.custom<Aspect>().nullable().default(null),
  investigation: investigationSchema.nullable().default(null),
  answer: answerSchema.nullable().default(null),
});

export type InvestigationStateType = typeof InvestigationState.State;
