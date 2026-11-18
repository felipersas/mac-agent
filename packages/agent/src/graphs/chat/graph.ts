import {
  AIMessage,
  type AIMessageChunk,
  type BaseMessage,
  type MessageContent,
  RemoveMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { Annotation, END, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import type { Answer, BudgetKind, ChartSpec, StepName } from "@mac-agent/shared";
import { z } from "zod";
import {
  BUDGET_NOTES,
  type BudgetLimits,
  type BudgetUsed,
  exhausted,
  NO_USAGE,
} from "../../domain/budget.ts";
import { buildAnswer } from "../../domain/citations.ts";
import { estimateCost } from "../../domain/pricing.ts";
import { createStreamRestorer, type Redactor, wrapMachineData } from "../../domain/redaction.ts";
import { formatLocal } from "../../domain/time-range.ts";
import type { BranchedEvent, ClockPort, ModelPort, RunStorePort } from "../../ports/index.ts";
import { chatSystemPrompt } from "../../prompts/chat/v1.ts";
import {
  type AgentTool,
  executeTool,
  fail,
  type ToolContext,
  type ToolOutcome,
} from "../../tools/tool.ts";

/** What one run brings to the graph, passed in `config.configurable.runtime`. */
export interface RunRuntime {
  readonly runId: string;
  readonly emit: (event: BranchedEvent) => void;
  /** The thread's redactor: nothing machine-derived reaches a model without it. */
  readonly redactor: Redactor;
  readonly toolContext: ToolContext;
}

export interface ChatGraphDeps {
  readonly models: ModelPort;
  readonly store: Pick<RunStorePort, "recordModelCall" | "recordUsage">;
  readonly clock: ClockPort;
  readonly tools: readonly AgentTool[];
  readonly limits: BudgetLimits;
  readonly checkpointer: BaseCheckpointSaver;
}

const replace = <T>(initial: () => T) =>
  Annotation<T>({ reducer: (_previous, next) => next, default: initial });

export const ChatState = Annotation.Root({
  ...MessagesAnnotation.spec,
  /** Budget spent by the current run. */
  used: replace<BudgetUsed>(() => NO_USAGE),
  /** Set when a budget ended the run early. */
  stop: replace<BudgetKind | null>(() => null),
  charts: replace<ChartSpec[]>(() => []),
  answer: replace<Answer | null>(() => null),
  /** Tool results so far in the thread; evidence ids continue across runs. */
  evidenceCount: replace<number>(() => 0),
});

type State = typeof ChatState.State;
type Update = typeof ChatState.Update;

const LIMIT_NOTE =
  "\n\n# Limit reached\n\nYou have used all the tool calls allowed for one answer. Answer now " +
  "with what you have found, and say plainly which part of the question you could not finish.";

/** The text of a message, whether its content is a string or content blocks. */
export function textOf(content: MessageContent): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : ""))
    .join("");
}

function runtimeOf(config: RunnableConfig): RunRuntime {
  const runtime = config.configurable?.runtime as RunRuntime | undefined;
  if (runtime === undefined) {
    throw new Error("The chat graph needs config.configurable.runtime.");
  }
  return runtime;
}

function throwIfAborted(config: RunnableConfig): void {
  if (config.signal?.aborted === true) {
    throw new DOMException("The run was cancelled.", "AbortError");
  }
}

/** Messages as stored for "inspect request": exactly what the provider receives. */
function describeMessages(messages: readonly BaseMessage[]): unknown[] {
  return messages.map((message) => ({
    role: message.getType(),
    content: message.content,
    ...(AIMessage.isInstance(message) && (message.tool_calls?.length ?? 0) > 0
      ? { toolCalls: message.tool_calls?.map(({ id, name, args }) => ({ id, name, args })) }
      : {}),
    ...(ToolMessage.isInstance(message) ? { toolCallId: message.tool_call_id } : {}),
  }));
}

/** Tool calls of earlier runs that never got a result (a cancelled or failed run). */
function danglingMessages(messages: readonly BaseMessage[]): RemoveMessage[] {
  const answered = new Set(
    messages.filter((m) => ToolMessage.isInstance(m)).map((m) => (m as ToolMessage).tool_call_id),
  );
  const removals: RemoveMessage[] = [];
  for (const message of messages) {
    if (!AIMessage.isInstance(message) || message.id === undefined) {
      continue;
    }
    const calls = message.tool_calls ?? [];
    if (
      calls.length > 0 &&
      !calls.every((call) => call.id !== undefined && answered.has(call.id))
    ) {
      removals.push(new RemoveMessage({ id: message.id }));
      const ids = new Set(calls.map((call) => call.id));
      for (const result of messages) {
        if (
          ToolMessage.isInstance(result) &&
          ids.has(result.tool_call_id) &&
          result.id !== undefined
        ) {
          removals.push(new RemoveMessage({ id: result.id }));
        }
      }
    }
  }
  return removals;
}

/**
 * The chat agent as an explicit graph:
 *
 *   prepare -> agent <-> tools
 *                 \-> finalize
 *
 * `agent` calls the model with the tools bound; `tools` runs the calls through
 * the ports and redacts every result; `finalize` restores placeholders, links
 * citations and attaches charts. The loop ends when the model stops calling
 * tools or a budget runs out.
 */
export function createChatGraph(deps: ChatGraphDeps) {
  const toolDefinitions = deps.tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: z.toJSONSchema(tool.input),
    },
  }));
  const toolsByName = new Map(deps.tools.map((tool) => [tool.name, tool]));

  /** Wraps a node so every run reports when the step starts and ends. */
  const step =
    (name: StepName, node: (state: State, config: RunnableConfig) => Promise<Update> | Update) =>
    async (state: State, config: RunnableConfig): Promise<Update> => {
      throwIfAborted(config);
      const { emit } = runtimeOf(config);
      const started = deps.clock.now();
      emit({ type: "step.started", step: name });
      const update = await node(state, config);
      emit({ type: "step.finished", step: name, durationMs: deps.clock.now() - started });
      return update;
    };

  const prepare = step("prepare", (state) => ({
    messages: danglingMessages(state.messages),
    used: NO_USAGE,
    stop: null,
    charts: [],
    answer: null,
  }));

  const agent = step("agent", async (state, config) => {
    const runtime = runtimeOf(config);
    const limit = exhausted(state.used, deps.limits);
    if (limit === "modelCalls" || limit === "tokens") {
      return { stop: limit };
    }
    // Out of tool calls: one last call without tools, to report what was found.
    const lastCall = limit === "toolCalls";
    const resolved = deps.models.get("reasoning");
    const model =
      lastCall || resolved.model.bindTools === undefined
        ? resolved.model
        : resolved.model.bindTools(toolDefinitions);

    const now = deps.clock.now();
    const timeZone = deps.clock.timeZone();
    const prompt = chatSystemPrompt({
      nowLocal: formatLocal(now, timeZone),
      timeZone,
      weekday: new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone }).format(now),
    });
    const messages = [new SystemMessage(prompt + (lastCall ? LIMIT_NOTE : "")), ...state.messages];

    const modelCallId = deps.store.recordModelCall({
      runId: runtime.runId,
      provider: resolved.provider,
      model: resolved.name,
      payload: {
        messages: describeMessages(messages),
        tools: lastCall ? [] : deps.tools.map((tool) => tool.name),
      },
    });

    const chunks: AIMessageChunk[] = [];
    const restorer = createStreamRestorer(runtime.redactor);
    const say = (text: string) => {
      if (text !== "") {
        runtime.emit({ type: "message.delta", text });
      }
    };
    const stream = await model.stream(messages, config.signal ? { signal: config.signal } : {});
    for await (const chunk of stream) {
      throwIfAborted(config);
      chunks.push(chunk);
      say(restorer.push(textOf(chunk.content)));
    }
    say(restorer.flush());
    const [first, ...rest] = chunks;
    if (first === undefined) {
      throw new Error("The model returned an empty response.");
    }
    const reply = rest.reduce((merged, chunk) => merged.concat(chunk), first);

    const tokens = reply.usage_metadata as
      | { input_tokens?: number; output_tokens?: number }
      | undefined;
    const inputTokens = tokens?.input_tokens ?? 0;
    const outputTokens = tokens?.output_tokens ?? 0;
    const usage = {
      provider: resolved.provider,
      model: resolved.name,
      inputTokens,
      outputTokens,
      costUsd: estimateCost(resolved.name, inputTokens, outputTokens),
    };
    deps.store.recordUsage(modelCallId, usage);
    runtime.emit({ type: "usage", modelCallId, usage });

    return {
      // Keep the provider's content blocks as they are; later turns replay them.
      messages: [
        new AIMessage({
          content: reply.content,
          tool_calls: reply.tool_calls ?? [],
          additional_kwargs: reply.additional_kwargs,
          response_metadata: reply.response_metadata,
          ...(reply.id === undefined ? {} : { id: reply.id }),
        }),
      ],
      used: {
        ...state.used,
        modelCalls: state.used.modelCalls + 1,
        tokens: state.used.tokens + inputTokens + outputTokens,
      },
      stop: lastCall ? "toolCalls" : null,
    };
  });

  const tools = step("tools", (state, config) => {
    const runtime = runtimeOf(config);
    const last = state.messages.at(-1);
    const calls = last !== undefined && AIMessage.isInstance(last) ? (last.tool_calls ?? []) : [];
    const results: ToolMessage[] = [];
    const charts = [...state.charts];
    let { evidenceCount } = state;
    let toolCalls = state.used.toolCalls;

    for (const call of calls) {
      throwIfAborted(config);
      const started = deps.clock.now();
      evidenceCount += 1;
      const evidenceId = `ev_${evidenceCount}`;
      const callId = call.id ?? evidenceId;
      // The model refers to masked values by placeholder; tools need the real ones.
      const input = runtime.redactor.restoreValue(call.args);
      runtime.emit({ type: "tool.called", callId, tool: call.name, input });

      const tool = toolsByName.get(call.name);
      let outcome: ToolOutcome;
      if (toolCalls >= deps.limits.toolCalls) {
        outcome = fail("internal", "Not run: the limit of tool calls for one answer was reached.");
      } else if (tool === undefined) {
        outcome = fail("invalid_input", `There is no tool named "${call.name}".`);
      } else {
        toolCalls += 1;
        outcome = executeTool(tool, input, runtime.toolContext);
      }
      if (outcome.ok && outcome.chart !== undefined) {
        charts.push(outcome.chart);
      }
      const visible = outcome.ok ? { ok: true, data: outcome.data } : outcome;
      runtime.emit({
        type: "tool.result",
        callId,
        tool: call.name,
        evidenceId,
        ok: outcome.ok,
        result: visible,
        durationMs: deps.clock.now() - started,
      });
      results.push(
        new ToolMessage({
          tool_call_id: callId,
          name: call.name,
          // The only path from the machine to the model: redacted, then delimited as data.
          content: wrapMachineData(
            evidenceId,
            JSON.stringify(runtime.redactor.redactValue(visible)),
          ),
        }),
      );
    }
    return { messages: results, charts, evidenceCount, used: { ...state.used, toolCalls } };
  });

  const finalize = step("finalize", (state, config) => {
    const runtime = runtimeOf(config);
    const last = [...state.messages].reverse().find((message) => AIMessage.isInstance(message));
    let text = runtime.redactor.restore(last === undefined ? "" : textOf(last.content)).trim();
    if (state.stop !== null) {
      text =
        `${text === "" ? "I ran out of budget before I could work out an answer." : text}\n\n` +
        `_This answer is incomplete: ${BUDGET_NOTES[state.stop]}. Ask me to continue and I will pick up from here._`;
    }
    const answer = buildAnswer(text, state.evidenceCount, state.charts);
    runtime.emit({ type: "message.completed", answer });
    return { answer };
  });

  const afterAgent = (state: State): "tools" | "finalize" => {
    const last = state.messages.at(-1);
    const wantsTools =
      last !== undefined && AIMessage.isInstance(last) && (last.tool_calls?.length ?? 0) > 0;
    return state.stop === null && wantsTools ? "tools" : "finalize";
  };

  return new StateGraph(ChatState)
    .addNode("prepare", prepare)
    .addNode("agent", agent)
    .addNode("tools", tools)
    .addNode("finalize", finalize)
    .addEdge(START, "prepare")
    .addEdge("prepare", "agent")
    .addConditionalEdges("agent", afterAgent, ["tools", "finalize"])
    .addEdge("tools", "agent")
    .addEdge("finalize", END)
    .compile({ checkpointer: deps.checkpointer });
}

export type ChatGraph = ReturnType<typeof createChatGraph>;
