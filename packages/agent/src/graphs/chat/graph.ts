import { END, START, StateGraph } from "@langchain/langgraph";
import { RunContextSchema } from "../runtime/context.ts";
import type { StreamProfile } from "../runtime/run-stream.ts";
import type { ChatGraphDeps } from "./deps.ts";
import { createAgentNode } from "./nodes/agent.ts";
import { finalize } from "./nodes/finalize.ts";
import { prepare } from "./nodes/prepare.ts";
import { createToolsNode } from "./nodes/tools.ts";
import { afterAgent } from "./routing.ts";
import { ChatState } from "./state.ts";

/**
 * The chat agent, built by hand rather than with a prebuilt agent so every
 * moving part is visible:
 *
 *   prepare -> agent <-> tools
 *                 \-> finalize
 *
 * The loop ends when the model stops calling tools or a budget runs out.
 */
export function createChatGraph(deps: ChatGraphDeps) {
  return new StateGraph(ChatState, RunContextSchema)
    .addNode("prepare", prepare)
    .addNode("agent", createAgentNode(deps))
    .addNode("tools", createToolsNode(deps))
    .addNode("finalize", finalize)
    .addEdge(START, "prepare")
    .addEdge("prepare", "agent")
    .addConditionalEdges("agent", afterAgent, ["tools", "finalize"])
    .addEdge("tools", "agent")
    .addEdge("finalize", END)
    .compile({ checkpointer: deps.checkpointer });
}

export type ChatGraph = ReturnType<typeof createChatGraph>;

/** How the chat graph's stream is shown: each node is a step; `agent` writes the answer. */
export const CHAT_STREAM: StreamProfile = {
  steps: { prepare: "prepare", agent: "agent", tools: "tools", finalize: "finalize" },
  speaking: ["agent"],
};
