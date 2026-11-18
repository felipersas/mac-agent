import type { GraphNode } from "@langchain/langgraph";
import { NO_USAGE } from "../../../domain/budget.ts";
import { removeDanglingToolCalls } from "../../../llm/messages.ts";
import type { RunContext } from "../../runtime/context.ts";
import type { ChatState } from "../state.ts";

/**
 * Starts a run on a clean slate: per-run state is reset, and tool calls a
 * cancelled or failed run left unanswered are dropped from the conversation.
 */
export const prepare: GraphNode<typeof ChatState, RunContext> = (state) => ({
  messages: removeDanglingToolCalls(state.messages),
  used: NO_USAGE,
  stop: null,
  charts: [],
  answer: null,
});
