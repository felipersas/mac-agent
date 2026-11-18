import type { BaseChatModelCallOptions } from "@langchain/core/language_models/chat_models";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";
import type { ModelPort } from "../../ports/index.ts";

/** One scripted reply of the model. */
export interface ScriptStep {
  readonly text?: string;
  readonly toolCalls?: readonly { name: string; args: Record<string, unknown>; id?: string }[];
  readonly usage?: { inputTokens: number; outputTokens: number };
  /** Thrown instead of replying, to simulate a provider failure. */
  readonly error?: Error;
  /**
   * Only answer a call whose messages contain this text. Parallel branches
   * reach the model in no fixed order, so each takes the reply meant for it.
   */
  readonly match?: string;
  /** Wait before replying; aborting during the wait rejects like a real provider. */
  readonly delayMs?: number;
}

export interface RecordedCall {
  readonly messages: BaseMessage[];
  /** Names of the tools offered in this call. */
  readonly tools: string[];
}

function abortable(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal?.aborted === true) {
      fail();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      fail();
    });
  });
}

/**
 * A chat model that plays back a script: queued text, tool calls and errors.
 * It is a real LangChain `BaseChatModel`, so graphs use it exactly like a
 * provider model, with no network.
 */
export class ScriptedChatModel extends BaseChatModel {
  readonly calls: RecordedCall[] = [];
  private readonly script: ScriptStep[];
  private tools: string[] = [];

  constructor(script: readonly ScriptStep[]) {
    super({});
    this.script = [...script];
  }

  _llmType(): string {
    return "scripted";
  }

  override bindTools(tools: readonly unknown[]): this {
    const bound = new ScriptedChatModel([]) as this;
    Object.assign(bound, { script: this.script, calls: this.calls });
    bound.tools = tools.map((tool) => {
      const definition = tool as { name?: unknown; function?: { name?: unknown } };
      return String(definition.name ?? definition.function?.name ?? "unknown");
    });
    return bound;
  }

  private async next(
    messages: BaseMessage[],
    signal: AbortSignal | undefined,
  ): Promise<ScriptStep> {
    this.calls.push({ messages, tools: this.tools });
    const text = messages.map((message) => JSON.stringify(message.content)).join("\n");
    const index = this.script.findIndex(
      (candidate) => candidate.match === undefined || text.includes(candidate.match),
    );
    const step = index === -1 ? undefined : this.script.splice(index, 1)[0];
    if (step === undefined) {
      throw new Error("The scripted model has no more replies.");
    }
    await abortable(step.delayMs ?? 0, signal);
    if (step.error !== undefined) {
      throw step.error;
    }
    return step;
  }

  override async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): AsyncGenerator<ChatGenerationChunk> {
    const step = await this.next(messages, options.signal);
    // Split into small pieces, like a provider stream.
    for (const piece of (step.text ?? "").match(/\S+\s*|\s+/g) ?? []) {
      await abortable(0, options.signal);
      yield new ChatGenerationChunk({
        text: piece,
        message: new AIMessageChunk({ content: piece }),
      });
    }
    const usage = step.usage ?? { inputTokens: 100, outputTokens: 20 };
    yield new ChatGenerationChunk({
      text: "",
      // The chunk fields type is narrower than what the constructor accepts.
      message: new AIMessageChunk({
        content: "",
        tool_call_chunks: (step.toolCalls ?? []).map((call, index) => ({
          name: call.name,
          args: JSON.stringify(call.args),
          id: call.id ?? `call_${this.calls.length}_${index}`,
          index,
          type: "tool_call_chunk" as const,
        })),
        usage_metadata: {
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          total_tokens: usage.inputTokens + usage.outputTokens,
        },
      } as never),
    });
  }

  async _generate(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): Promise<ChatResult> {
    let merged: AIMessageChunk | undefined;
    for await (const chunk of this._streamResponseChunks(messages, options)) {
      const message = chunk.message as AIMessageChunk;
      merged = merged === undefined ? message : merged.concat(message);
    }
    const message = new AIMessage({
      content: merged?.content ?? "",
      tool_calls: merged?.tool_calls ?? [],
      ...(merged?.usage_metadata === undefined ? {} : { usage_metadata: merged.usage_metadata }),
    });
    return { generations: [{ text: String(message.content), message }] };
  }
}

export type { BaseChatModelCallOptions };

/** A `ModelPort` whose every role is the same scripted model. */
export function createScriptedModelPort(
  script: readonly ScriptStep[],
): ModelPort & { model: ScriptedChatModel } {
  const model = new ScriptedChatModel(script);
  return { model, get: () => ({ model, provider: "scripted", name: "scripted-1" }) };
}
