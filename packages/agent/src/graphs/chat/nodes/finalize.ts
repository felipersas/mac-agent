import { AIMessage } from "@langchain/core/messages";
import type { GraphNode } from "@langchain/langgraph";
import { BUDGET_NOTES } from "../../../domain/budget.ts";
import { buildAnswer } from "../../../domain/citations.ts";
import { textOf } from "../../../llm/messages.ts";
import { contextOf, type RunContext } from "../../runtime/context.ts";
import { emit } from "../../runtime/events.ts";
import type { ChatState } from "../state.ts";

/**
 * Turns the last model reply into the answer the user sees: placeholders
 * restored, citations linked to evidence, uncited figures flagged, charts
 * attached, and a note when a budget cut the run short.
 */
export const finalize: GraphNode<typeof ChatState, RunContext> = (state, config) => {
  const { redactor, evidence } = contextOf(config);
  const last = [...state.messages].reverse().find((message) => AIMessage.isInstance(message));
  let text = redactor.restore(last === undefined ? "" : textOf(last.content)).trim();
  if (state.stop !== null) {
    text =
      `${text === "" ? "I ran out of budget before I could work out an answer." : text}\n\n` +
      `_This answer is incomplete: ${BUDGET_NOTES[state.stop]}. Ask me to continue and I will pick up from here._`;
  }
  const answer = buildAnswer(text, evidence.count(), state.charts);
  emit(config, { type: "message.completed", answer });
  return { answer, evidenceCount: evidence.count() };
};
