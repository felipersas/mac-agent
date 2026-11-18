import { Send } from "@langchain/langgraph";
import type { Aspect } from "@mac-agent/shared";
import type { InvestigationStateType } from "./state.ts";

/**
 * The `Send` that starts one worker. Its payload is the worker's input state,
 * not the investigation's, which is why these routers are not typed with
 * `ConditionalEdgeRouter` (that type assumes both share one state).
 */
const examine = (aspect: Aspect, state: InvestigationStateType) =>
  new Send("investigate", { aspect, ask: state.question });

/** Fan-out: one parallel worker per planned aspect. */
export const fanOut = (state: InvestigationStateType): "synthesize" | Send[] =>
  state.plan.length === 0 ? "synthesize" : state.plan.map((aspect) => examine(aspect, state));

/** After a round: examine the follow-up aspect, or finish. */
export const afterSynthesis = (state: InvestigationStateType): "finalize" | Send[] =>
  state.followup === null ? "finalize" : [examine(state.followup, state)];
