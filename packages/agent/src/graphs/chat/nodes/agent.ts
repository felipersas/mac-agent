import { SystemMessage } from "@langchain/core/messages";
import type { GraphNode } from "@langchain/langgraph";
import { exhausted } from "../../../domain/budget.ts";
import { formatLocal } from "../../../domain/time-range.ts";
import { callModel, totalTokens } from "../../../llm/call-model.ts";
import { chatSystemPrompt } from "../../../prompts/chat/v1.ts";
import type { RunContext } from "../../runtime/context.ts";
import { toModelTools } from "../../runtime/tool-calls.ts";
import type { ChatGraphDeps } from "../deps.ts";
import type { ChatState } from "../state.ts";

const LIMIT_NOTE =
  "\n\n# Limit reached\n\nYou have used all the tool calls allowed for one answer. Answer now " +
  "with what you have found, and say plainly which part of the question you could not finish.";

/**
 * The model turn: the conversation plus the system prompt, with the tools
 * offered. When the tool-call budget is spent it makes one closing call
 * without tools; when the model-call or token budget is spent it makes none.
 */
export function createAgentNode(deps: ChatGraphDeps): GraphNode<typeof ChatState, RunContext> {
  const tools = toModelTools(deps.tools);
  return async (state, config) => {
    const limit = exhausted(state.used, deps.limits);
    if (limit === "modelCalls" || limit === "tokens") {
      return { stop: limit };
    }
    const closing = limit === "toolCalls";
    const now = deps.clock.now();
    const timeZone = deps.clock.timeZone();
    const system = chatSystemPrompt({
      nowLocal: formatLocal(now, timeZone),
      timeZone,
      weekday: new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone }).format(now),
    });
    const { message, usage } = await callModel(
      deps.models.get("reasoning"),
      [new SystemMessage(system + (closing ? LIMIT_NOTE : "")), ...state.messages],
      config,
      closing ? [] : tools,
    );
    return {
      messages: [message],
      used: {
        ...state.used,
        modelCalls: state.used.modelCalls + 1,
        tokens: state.used.tokens + totalTokens(usage),
      },
      stop: closing ? ("toolCalls" as const) : null,
    };
  };
}
