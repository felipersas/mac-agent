import { AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import type { StepName } from "@mac-agent/shared";
import { createStreamRestorer } from "../../domain/redaction.ts";
import { textOf } from "../../llm/messages.ts";
import { RunRecorder } from "../../llm/run-recorder.ts";
import type { BranchedEvent, ClockPort, RunStorePort } from "../../ports/index.ts";
import type { RunContext } from "./context.ts";
import type { NodeEvent } from "./events.ts";

/** How a graph's stream maps to what the user sees. Each graph exports one. */
export interface StreamProfile {
  /** Node name to the step shown in the trace. Nodes left out are internal. */
  readonly steps: Readonly<Record<string, StepName>>;
  /** Top-level nodes whose model output is the answer being written. */
  readonly speaking: readonly string[];
  /**
   * The parallel branch a task belongs to, from its input (a `Send` payload).
   * Everything that runs inside that task is tagged with it.
   */
  readonly branch?: (node: string, input: unknown) => string | undefined;
}

/** The part of a compiled graph the run stream needs. */
export interface StreamableGraph {
  stream(input: unknown, config: Record<string, unknown>): Promise<AsyncIterable<unknown>>;
}

export interface RunStreamOptions {
  readonly context: RunContext;
  readonly profile: StreamProfile;
  readonly clock: ClockPort;
  /** Receives every run event, in order. */
  readonly emit: (event: BranchedEvent) => void;
  /** Checkpointed graphs continue this thread. */
  readonly threadId?: string;
  readonly signal?: AbortSignal;
  /** Where model calls are recorded; without it, calls run unrecorded. */
  readonly store?: Pick<RunStorePort, "recordModelCall" | "recordUsage">;
}

type TaskChunk = { id: string; name: string; input?: unknown; result?: unknown; error?: unknown };
type MessageChunk = [BaseMessage, { langgraph_node?: string }];

/**
 * Runs a graph and turns its stream into run events. This is the only place
 * that knows LangGraph's stream modes:
 *
 * - `tasks`    -> `step.started` / `step.finished`
 * - `messages` -> `message.delta`, with placeholders restored
 * - `custom`   -> the domain events nodes write (tool calls, plans, answers)
 * - `values`   -> the final state, which is returned
 *
 * Model calls are recorded by a `RunRecorder` callback attached here, which
 * also produces the `usage` events.
 *
 * Nodes therefore stay plain state transformers, and every graph is observed
 * the same way.
 */
export async function streamRun<State>(
  graph: StreamableGraph,
  input: unknown,
  options: RunStreamOptions,
): Promise<State> {
  const { profile, clock, emit } = options;
  const branches = new Map<string, string>();
  const startedAt = new Map<string, number>();
  let restorer = createStreamRestorer(options.context.redactor);
  let state: unknown;

  /** The branch of a namespace such as `["investigate:<task id>", "think:<task id>"]`. */
  const branchOf = (namespace: readonly string[]): string | undefined => {
    for (const segment of namespace) {
      const branch = branches.get(segment.slice(segment.indexOf(":") + 1));
      if (branch !== undefined) {
        return branch;
      }
    }
    return undefined;
  };
  const tagged = <T extends object>(event: T, branch: string | undefined) =>
    (branch === undefined ? event : { ...event, branch }) as T & BranchedEvent;
  const say = (text: string) => {
    if (text !== "") {
      emit({ type: "message.delta", text });
    }
  };

  const onTask = (namespace: readonly string[], task: TaskChunk) => {
    const starting = "input" in task;
    if (starting) {
      const own = profile.branch?.(task.name, task.input);
      if (own !== undefined) {
        branches.set(task.id, own);
      }
    }
    const step = profile.steps[task.name];
    if (step === undefined) {
      return;
    }
    const branch = branches.get(task.id) ?? branchOf(namespace);
    const speaks = namespace.length === 0 && profile.speaking.includes(task.name);
    if (starting) {
      startedAt.set(task.id, clock.now());
      if (speaks) {
        restorer = createStreamRestorer(options.context.redactor);
      }
      emit(tagged({ type: "step.started" as const, step }, branch));
    } else if (task.error === null || task.error === undefined) {
      if (speaks) {
        say(restorer.flush());
      }
      const durationMs = clock.now() - (startedAt.get(task.id) ?? clock.now());
      emit(tagged({ type: "step.finished" as const, step, durationMs }, branch));
    }
  };

  const recorder =
    options.store === undefined
      ? undefined
      : new RunRecorder({
          runId: options.context.runId,
          store: options.store,
          onUsage: (modelCallId, usage, namespace) =>
            emit(
              tagged(
                { type: "usage" as const, modelCallId, usage },
                branchOf(namespace.split("|")),
              ),
            ),
        });

  const stream = await graph.stream(input, {
    context: options.context,
    streamMode: ["tasks", "messages", "custom", "values"],
    subgraphs: true,
    recursionLimit: 60,
    ...(options.threadId === undefined ? {} : { configurable: { thread_id: options.threadId } }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(recorder === undefined ? {} : { callbacks: [recorder] }),
  });

  for await (const chunk of stream) {
    const [namespace, mode, data] = chunk as [string[], string, unknown];
    if (mode === "tasks") {
      onTask(namespace, data as TaskChunk);
    } else if (mode === "custom") {
      emit(tagged(data as NodeEvent, branchOf(namespace)));
    } else if (mode === "messages") {
      const [message, metadata] = data as MessageChunk;
      const speaking =
        namespace.length === 0 && profile.speaking.includes(metadata.langgraph_node ?? "");
      if (speaking && AIMessageChunk.isInstance(message)) {
        say(restorer.push(textOf(message.content)));
      }
    } else if (mode === "values" && namespace.length === 0) {
      state = data;
    }
  }
  return state as State;
}
