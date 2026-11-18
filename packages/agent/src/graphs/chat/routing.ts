import type { ConditionalEdgeRouter } from "@langchain/langgraph";
import { pendingToolCalls } from "../../llm/messages.ts";
import type { RunContext } from "../runtime/context.ts";
import type { ChatState } from "./state.ts";

/** After a model turn: run the tools it asked for, or finish. */
export const afterAgent: ConditionalEdgeRouter<
  typeof ChatState,
  RunContext,
  "tools" | "finalize"
> = (state) =>
  state.stop === null && pendingToolCalls(state.messages).length > 0 ? "tools" : "finalize";
