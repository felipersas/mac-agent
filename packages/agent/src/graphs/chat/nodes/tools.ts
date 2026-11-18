import type { GraphNode } from "@langchain/langgraph";
import { pendingToolCalls } from "../../../llm/messages.ts";
import type { RunContext } from "../../runtime/context.ts";
import { runToolCalls } from "../../runtime/tool-calls.ts";
import type { ChatGraphDeps } from "../deps.ts";
import type { ChatState } from "../state.ts";

/** Runs the tool calls of the last model reply, within the run's tool budget. */
export function createToolsNode(deps: ChatGraphDeps): GraphNode<typeof ChatState, RunContext> {
  const tools = new Map(deps.tools.map((tool) => [tool.name, tool]));
  return (state, config) => {
    const results = runToolCalls(
      pendingToolCalls(state.messages),
      tools,
      { remaining: deps.limits.toolCalls - state.used.toolCalls },
      deps.clock,
      config,
    );
    return {
      messages: results.messages,
      charts: [...state.charts, ...results.charts],
      used: { ...state.used, toolCalls: state.used.toolCalls + results.executed },
    };
  };
}
