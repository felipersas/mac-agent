import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { BaseMessage } from "@langchain/core/messages";
import type { LLMResult } from "@langchain/core/outputs";
import type { Usage } from "@mac-agent/shared";
import { estimateCost } from "../domain/pricing.ts";
import type { RunStorePort } from "../ports/index.ts";
import type { CallMetadata } from "./call-model.ts";
import { describeMessages } from "./messages.ts";

export interface RunRecorderOptions {
  readonly runId: string;
  readonly store: Pick<RunStorePort, "recordModelCall" | "recordUsage">;
  /** Called with the usage of each finished call and the namespace it ran in. */
  readonly onUsage: (modelCallId: string, usage: Usage, namespace: string) => void;
}

/**
 * Records every model call of a run through LangChain callbacks: the exact
 * payload when the call starts ("inspect what was sent") and tokens and cost
 * when it ends. Nodes do not record anything themselves; attaching this
 * handler to the run's config is enough, whichever graph runs.
 */
export class RunRecorder extends BaseCallbackHandler {
  name = "run-recorder";
  private readonly options: RunRecorderOptions;
  private readonly calls = new Map<string, { id: string; meta: CallMetadata; namespace: string }>();

  constructor(options: RunRecorderOptions) {
    super();
    this.options = options;
  }

  override handleChatModelStart(
    _llm: unknown,
    messages: BaseMessage[][],
    callId: string,
    _parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    _tags?: string[],
    metadata?: Record<string, unknown>,
  ): void {
    const meta: CallMetadata = {
      provider: String(metadata?.provider ?? "unknown"),
      model: String(metadata?.model ?? "unknown"),
      tools: Array.isArray(metadata?.tools) ? metadata.tools.map(String) : [],
    };
    const id = this.options.store.recordModelCall({
      runId: this.options.runId,
      provider: meta.provider,
      model: meta.model,
      payload: { messages: describeMessages(messages[0] ?? []), tools: meta.tools },
    });
    this.calls.set(callId, {
      id,
      meta,
      namespace: String(metadata?.langgraph_checkpoint_ns ?? ""),
    });
  }

  override handleLLMEnd(output: LLMResult, callId: string): void {
    const call = this.calls.get(callId);
    if (call === undefined) {
      return;
    }
    this.calls.delete(callId);
    const message = (output.generations[0]?.[0] as { message?: BaseMessage } | undefined)?.message;
    const tokens = (
      message as { usage_metadata?: { input_tokens?: number; output_tokens?: number } }
    )?.usage_metadata;
    const inputTokens = tokens?.input_tokens ?? 0;
    const outputTokens = tokens?.output_tokens ?? 0;
    const usage: Usage = {
      provider: call.meta.provider,
      model: call.meta.model,
      inputTokens,
      outputTokens,
      costUsd: estimateCost(call.meta.model, inputTokens, outputTokens),
    };
    this.options.store.recordUsage(call.id, usage);
    this.options.onUsage(call.id, usage, call.namespace);
  }

  override handleLLMError(_error: unknown, callId: string): void {
    this.calls.delete(callId);
  }
}
