import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BaseChatModel, type BindToolsInput } from "@langchain/core/language_models/chat_models";
import {
  AIMessage,
  type AIMessageChunk,
  type BaseMessage,
  type MessageContent,
  type ToolCall,
  type UsageMetadata,
} from "@langchain/core/messages";
import { ChatGenerationChunk, type ChatResult } from "@langchain/core/outputs";
import { type ModelPort, ScriptedChatModel, textOf } from "@mac-agent/agent/eval-kit";

/**
 * Record and replay of model replies. Replay is the default: CI and the
 * everyday run never call a model. A request is identified by its content, so
 * any change to a prompt, a message or a tool invalidates its reply on purpose.
 */

export type RecordingMode = "replay" | "record" | "live";

export interface StoredReply {
  readonly text: string;
  readonly toolCalls: readonly { name: string; args: Record<string, unknown>; id: string }[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

interface StoredLine {
  readonly model: string;
  readonly reply: StoredReply;
}

/** One JSONL file of replies for a suite. `record` starts empty and overwrites. */
export class RecordingStore {
  private readonly replies = new Map<string, StoredLine>();

  readonly file: string;
  readonly mode: "replay" | "record";

  constructor(file: string, mode: "replay" | "record") {
    this.file = file;
    this.mode = mode;
    if (mode === "replay" && existsSync(file)) {
      for (const [index, line] of readFileSync(file, "utf8").split("\n").entries()) {
        if (line.trim() === "") {
          continue;
        }
        const parsed = JSON.parse(line) as { key: string; model: string; reply: StoredReply };
        if (typeof parsed.key !== "string") {
          throw new Error(`${file}: line ${index + 1} has no key`);
        }
        this.replies.set(parsed.key, { model: parsed.model, reply: parsed.reply });
      }
    }
  }

  get(key: string): StoredReply | undefined {
    return this.replies.get(key)?.reply;
  }

  put(key: string, model: string, reply: StoredReply): void {
    this.replies.set(key, { model, reply });
  }

  get size(): number {
    return this.replies.size;
  }

  /** Writes every reply, sorted by key so that diffs of a re-record stay readable. */
  save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const lines = [...this.replies.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, line]) => JSON.stringify({ key, model: line.model, reply: line.reply }));
    writeFileSync(this.file, lines.length === 0 ? "" : `${lines.join("\n")}\n`);
  }
}

/** Hash of the model name, the messages (role, content, tool calls) and the tool names. */
export function requestKey(
  model: string,
  messages: readonly BaseMessage[],
  tools: readonly string[],
): string {
  // Tool call ids are random per provider call, so they are left out of the key.
  const normalized = messages.map((message) => ({
    role: message.getType(),
    content: message.content,
    toolCalls: AIMessage.isInstance(message)
      ? (message.tool_calls ?? []).map(({ name, args }) => ({ name, args }))
      : [],
  }));
  return createHash("sha256")
    .update(JSON.stringify({ model, messages: normalized, tools: [...tools].sort() }))
    .digest("hex");
}

function toolNames(definitions: readonly unknown[]): string[] {
  return definitions.map((definition) => {
    const tool = definition as { name?: unknown; function?: { name?: unknown } };
    return String(tool.name ?? tool.function?.name ?? "unknown");
  });
}

interface ReplyLike {
  readonly content: MessageContent;
  readonly tool_calls?: readonly ToolCall[] | undefined;
  readonly usage_metadata?: UsageMetadata | undefined;
}

function toStored(message: ReplyLike): StoredReply {
  return {
    text: textOf(message.content),
    toolCalls: (message.tool_calls ?? []).map((call, index) => ({
      name: call.name,
      args: call.args,
      id: call.id ?? `call_${index}`,
    })),
    inputTokens: message.usage_metadata?.input_tokens ?? 0,
    outputTokens: message.usage_metadata?.output_tokens ?? 0,
  };
}

/**
 * A real `BaseChatModel` that answers from a recording (replay) or from the
 * wrapped model, storing the reply (record). Both stream the reply through
 * `ScriptedChatModel`, so the graph sees the same chunks either way.
 */
export class RecordingChatModel extends BaseChatModel {
  private readonly config: { base: BaseChatModel; name: string; store: RecordingStore };
  private readonly toolDefs: readonly BindToolsInput[];

  constructor(
    config: { base: BaseChatModel; name: string; store: RecordingStore },
    toolDefs: readonly BindToolsInput[] = [],
  ) {
    super({});
    this.config = config;
    this.toolDefs = toolDefs;
  }

  _llmType(): string {
    return "recording";
  }

  override bindTools(tools: readonly BindToolsInput[]): this {
    return new RecordingChatModel(this.config, tools) as this;
  }

  override async *_streamResponseChunks(
    messages: BaseMessage[],
    options: this["ParsedCallOptions"],
  ): AsyncGenerator<ChatGenerationChunk> {
    const names = toolNames(this.toolDefs);
    const key = requestKey(this.config.name, messages, names);
    const reply =
      this.config.store.mode === "replay"
        ? this.replay(key)
        : await this.record(key, messages, options.signal);
    const playback = new ScriptedChatModel([
      {
        text: reply.text,
        toolCalls: reply.toolCalls,
        usage: { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens },
      },
    ]);
    const stream = await playback.stream(
      messages,
      options.signal ? { signal: options.signal } : {},
    );
    for await (const chunk of stream) {
      yield new ChatGenerationChunk({ text: textOf(chunk.content), message: chunk });
    }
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

  private replay(key: string): StoredReply {
    const found = this.config.store.get(key);
    if (found === undefined) {
      throw new Error(
        `Recording is stale: no reply is stored for this request (model ${this.config.name}, ` +
          `key ${key.slice(0, 12)}) in ${this.config.store.file}. The prompt, the messages or ` +
          "the tools changed since it was recorded. Re-record with: " +
          "ANTHROPIC_API_KEY=<key> pnpm eval --mode record",
      );
    }
    return found;
  }

  private async record(
    key: string,
    messages: BaseMessage[],
    signal: AbortSignal | undefined,
  ): Promise<StoredReply> {
    const base = this.config.base;
    const bound =
      this.toolDefs.length > 0 && base.bindTools !== undefined
        ? base.bindTools([...this.toolDefs])
        : base;
    const message = (await bound.invoke(messages, signal ? { signal } : {})) as ReplyLike;
    const reply = toStored(message);
    this.config.store.put(key, this.config.name, reply);
    return reply;
  }
}

/** Wraps a model port so every model it hands out records or replays. */
export function recordingModelPort(port: ModelPort, store: RecordingStore): ModelPort {
  return {
    get(role) {
      const resolved = port.get(role);
      return {
        ...resolved,
        model: new RecordingChatModel({
          base: resolved.model,
          name: resolved.name,
          store,
        }),
      };
    },
  };
}
