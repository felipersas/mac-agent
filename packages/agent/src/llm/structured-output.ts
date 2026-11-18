import { type BaseMessage, HumanMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";
import { AgentError } from "../domain/errors.ts";
import type { ResolvedModel } from "../ports/index.ts";
import { callModel, type ModelUsage } from "./call-model.ts";

export interface StructuredRequest<T> {
  /** Name of the tool the model must call with the result. */
  readonly name: string;
  readonly description: string;
  readonly schema: z.ZodType<T>;
}

export interface StructuredReply<T> {
  readonly value: T;
  /** One entry per model call made (two when a correction was needed). */
  readonly calls: readonly ModelUsage[];
}

/**
 * Structured output as a tool call: the model is asked to call `name` with
 * arguments matching `schema`, which are then validated. An invalid or
 * missing call gets one correction before the run fails.
 *
 * LangChain's `withStructuredOutput` is not used because it forces the tool
 * with `tool_choice`, which current Anthropic models reject.
 */
export async function structuredOutput<T>(
  resolved: ResolvedModel,
  messages: BaseMessage[],
  config: RunnableConfig,
  request: StructuredRequest<T>,
): Promise<StructuredReply<T>> {
  const calls: ModelUsage[] = [];
  let attempt = messages;
  for (let tries = 0; tries < 2; tries += 1) {
    const { message, usage } = await callModel(resolved, attempt, config, [request]);
    calls.push(usage);
    const call = message.tool_calls?.find((candidate) => candidate.name === request.name);
    const parsed = request.schema.safeParse(call?.args);
    if (parsed.success) {
      return { value: parsed.data, calls };
    }
    const problem =
      call === undefined ? `You did not call ${request.name}.` : z.prettifyError(parsed.error);
    attempt = [
      ...messages,
      new HumanMessage(`${problem} Call ${request.name} again with valid arguments.`),
    ];
  }
  throw new AgentError("provider", `The model did not return a valid ${request.name}.`);
}
