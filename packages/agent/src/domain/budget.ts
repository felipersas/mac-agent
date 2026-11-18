import type { BudgetKind } from "@mac-agent/shared";

/** Hard limits of one run. */
export interface BudgetLimits {
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly tokens: number;
}

export const DEFAULT_BUDGET: BudgetLimits = { modelCalls: 8, toolCalls: 12, tokens: 60_000 };

export interface BudgetUsed {
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly tokens: number;
}

export const NO_USAGE: BudgetUsed = { modelCalls: 0, toolCalls: 0, tokens: 0 };

/** The first limit already reached, if any. */
export function exhausted(used: BudgetUsed, limits: BudgetLimits): BudgetKind | null {
  if (used.tokens >= limits.tokens) {
    return "tokens";
  }
  if (used.modelCalls >= limits.modelCalls) {
    return "modelCalls";
  }
  if (used.toolCalls >= limits.toolCalls) {
    return "toolCalls";
  }
  return null;
}

export const BUDGET_NOTES: Record<BudgetKind, string> = {
  modelCalls: "the limit of model calls for one answer was reached",
  toolCalls: "the limit of tool calls for one answer was reached",
  tokens: "the token limit for one answer was reached",
};
