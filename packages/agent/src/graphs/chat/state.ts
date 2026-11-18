import { MessagesValue, StateSchema } from "@langchain/langgraph";
import { answerSchema, budgetKindSchema, chartSpecSchema } from "@mac-agent/shared";
import * as z from "zod";
import { type BudgetUsed, NO_USAGE } from "../../domain/budget.ts";

/**
 * State of the chat graph. `messages` is the conversation and persists in the
 * thread's checkpoints; the other keys describe the run in progress and are
 * reset by `prepare`.
 */
export const ChatState = new StateSchema({
  messages: MessagesValue,
  /** Budget spent by the current run. */
  used: z.custom<BudgetUsed>().default(() => NO_USAGE),
  /** Set when a budget ended the run early. */
  stop: budgetKindSchema.nullable().default(null),
  charts: z.array(chartSpecSchema).default(() => []),
  answer: answerSchema.nullable().default(null),
  /** Evidence ids handed out in the thread so far, so the next run continues the count. */
  evidenceCount: z.number().default(0),
});

export type ChatStateType = typeof ChatState.State;
