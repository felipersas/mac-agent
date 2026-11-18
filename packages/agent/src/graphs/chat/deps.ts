import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import type { BudgetLimits } from "../../domain/budget.ts";
import type { ClockPort, ModelPort } from "../../ports/index.ts";
import type { AgentTool } from "../../tools/tool.ts";

/** What the chat graph is built from. Fixed for the life of the process. */
export interface ChatGraphDeps {
  readonly models: ModelPort;
  readonly clock: ClockPort;
  readonly tools: readonly AgentTool[];
  readonly limits: BudgetLimits;
  readonly checkpointer: BaseCheckpointSaver;
}
