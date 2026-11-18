import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import * as z from "zod";
import type { Redactor } from "../../domain/redaction.ts";
import type { ToolContext } from "../../tools/tool.ts";

/** Hands out the evidence ids of a run; shared by every parallel branch. */
export interface EvidenceIds {
  next(): string;
  /** How many ids have been handed out in the thread so far. */
  count(): number;
}

export function createEvidenceIds(startAt = 0): EvidenceIds {
  let count = startAt;
  return {
    next: () => `ev_${++count}`,
    count: () => count,
  };
}

/**
 * What one run brings to a graph, passed as LangGraph runtime context
 * (`graph.stream(input, { context })`). Dependencies that never change, such
 * as the models and the clock, are closed over when the graph is built
 * instead; this is only what differs from run to run.
 */
export const RunContextSchema = z.object({
  runId: z.string(),
  /** The thread's redactor: nothing machine-derived reaches a model without it. */
  redactor: z.custom<Redactor>(),
  /** What tools can reach. */
  tools: z.custom<ToolContext>(),
  evidence: z.custom<EvidenceIds>(),
});

export type RunContext = z.infer<typeof RunContextSchema>;

/** The node config every graph of the agent receives. */
export type RunConfig = LangGraphRunnableConfig<RunContext>;

export function contextOf(config: RunConfig): RunContext {
  if (config.context === undefined) {
    throw new Error("This graph must be run with a run context.");
  }
  return config.context;
}

export function throwIfAborted(config: RunConfig): void {
  if (config.signal?.aborted === true) {
    throw new DOMException("The run was cancelled.", "AbortError");
  }
}
