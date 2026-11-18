import { AIMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import type { z } from "zod";
import type { ResolvedModel } from "../ports/index.ts";

/** A tool as offered to a model: LangChain converts it to each provider's format. */
export interface ModelTool {
  readonly name: string;
  readonly description: string;
  readonly schema: z.ZodType;
}

export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface ModelReply {
  readonly message: AIMessage;
  readonly usage: ModelUsage;
}

/** What `RunRecorder` reads from a call's metadata. */
export interface CallMetadata {
  readonly provider: string;
  readonly model: string;
  readonly tools: readonly string[];
}

/**
 * The one way the agent calls a chat model. It binds the offered tools,
 * streams the reply (so LangGraph's `messages` stream mode sees tokens as they
 * arrive) and returns the assembled message with its token usage.
 *
 * The node's `config` is passed through: it carries the abort signal and the
 * callbacks, which is how every call is recorded without the node knowing.
 */
export async function callModel(
  resolved: ResolvedModel,
  messages: BaseMessage[],
  config: RunnableConfig,
  tools: readonly ModelTool[] = [],
): Promise<ModelReply> {
  const model =
    tools.length === 0 || resolved.model.bindTools === undefined
      ? resolved.model
      : resolved.model.bindTools([...tools]);
  const metadata: CallMetadata = {
    provider: resolved.provider,
    model: resolved.name,
    tools: tools.map((tool) => tool.name),
  };
  const chunks: AIMessageChunk[] = [];
  const stream = await model.stream(messages, {
    ...config,
    metadata: { ...config.metadata, ...metadata },
  });
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  const [first, ...rest] = chunks;
  if (first === undefined) {
    throw new Error("The model returned an empty response.");
  }
  const reply = rest.reduce((merged, chunk) => merged.concat(chunk), first);
  const tokens = reply.usage_metadata as
    | { input_tokens?: number; output_tokens?: number }
    | undefined;
  return {
    // Provider content blocks are kept as they are: later turns replay them.
    message: new AIMessage({
      content: reply.content,
      tool_calls: reply.tool_calls ?? [],
      additional_kwargs: reply.additional_kwargs,
      response_metadata: reply.response_metadata,
      ...(reply.id === undefined ? {} : { id: reply.id }),
    }),
    usage: { inputTokens: tokens?.input_tokens ?? 0, outputTokens: tokens?.output_tokens ?? 0 },
  };
}

export const totalTokens = (usage: ModelUsage) => usage.inputTokens + usage.outputTokens;
