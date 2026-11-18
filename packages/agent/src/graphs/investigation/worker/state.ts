import { MessagesValue, StateSchema } from "@langchain/langgraph";
import { type Aspect, aspectSchema } from "@mac-agent/shared";
import * as z from "zod";
import { fanIn } from "../state.ts";

const NO_ASPECT: Aspect = { id: "cpu", brief: "" };

/**
 * State of one worker. `aspect` and `ask` arrive in the `Send` payload; the
 * rest is the worker's own loop. Only the `fanIn` channels are shared with
 * the investigation, so they are all a worker contributes to it.
 */
export const WorkerState = new StateSchema({
  aspect: aspectSchema.default(NO_ASPECT),
  /** The owner's question, for context. */
  ask: z.string().default(""),
  messages: MessagesValue,
  turns: z.number().default(0),
  toolCalls: z.number().default(0),
  /** Evidence ids this worker produced; its findings may cite only these. */
  evidence: z.array(z.string()).default(() => []),
  /** Set when the worker could not finish; it then reports the aspect as failed. */
  failed: z.boolean().default(false),
  ...fanIn,
});

export type WorkerStateType = typeof WorkerState.State;
