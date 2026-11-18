import { AIMessage, HumanMessage } from "@langchain/core/messages";
import type { Exchange, RunEvent, RunMode, RunSummary } from "@mac-agent/shared";
import { isTerminalEvent } from "@mac-agent/shared";
import { isAbortError, toAgentError } from "../domain/errors.ts";
import type { MachineIdentity } from "../domain/metrics.ts";
import { createRedactor } from "../domain/redaction.ts";
import { CHAT_STREAM, type ChatGraph } from "../graphs/chat/graph.ts";
import type { ChatStateType } from "../graphs/chat/state.ts";
import { INVESTIGATION_STREAM, type InvestigationGraph } from "../graphs/investigation/graph.ts";
import type { InvestigationStateType } from "../graphs/investigation/state.ts";
import { createEvidenceIds, type RunContext } from "../graphs/runtime/context.ts";
import { streamRun } from "../graphs/runtime/run-stream.ts";
import type {
  AnomalyStorePort,
  BranchedEvent,
  ClockPort,
  LoggerPort,
  MetricsPort,
  RunStorePort,
} from "../ports/index.ts";

export const DEFAULT_THREAD_TITLE = "New conversation";
const TITLE_LENGTH = 60;

export class RunConflictError extends Error {
  constructor() {
    super("This conversation already has an answer in progress.");
    this.name = "RunConflictError";
  }
}

export interface RunManagerDeps {
  readonly graph: ChatGraph;
  readonly investigation: InvestigationGraph;
  readonly store: RunStorePort;
  readonly metrics: MetricsPort;
  readonly anomalies: AnomalyStorePort;
  readonly clock: ClockPort;
  readonly identity: MachineIdentity;
  readonly logger: LoggerPort;
}

export interface RunManager {
  /** Starts a run; throws `RunConflictError` if the thread already has one. */
  start(threadId: string, input: string, mode?: RunMode): RunSummary;
  /** Asks a run to stop. False when it is not running. */
  cancel(runId: string): boolean;
  /**
   * Delivers every event after `afterSeq`, stored ones first and then live
   * ones, in order and without duplicates. Returns how to stop listening.
   */
  subscribe(runId: string, afterSeq: number, listener: (event: RunEvent) => void): () => void;
  /** Resolves when the run has ended; for tests and shutdown. */
  settled(runId: string): Promise<void>;
}

function titleFrom(input: string): string {
  const line = input.trim().split("\n")[0] ?? "";
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : line;
}

/**
 * Runs the chat graph for a thread and turns it into the run lifecycle every
 * client sees: events are stored before they are delivered, so a late
 * subscriber replays them, and a run always ends with exactly one terminal
 * event, whatever happened.
 */
export function createRunManager(deps: RunManagerDeps): RunManager {
  const { store, logger } = deps;
  const active = new Map<string, { controller: AbortController; done: Promise<void> }>();
  const listeners = new Map<string, Set<(event: RunEvent) => void>>();

  function emit(runId: string, body: BranchedEvent): void {
    const event = store.appendEvent(runId, body);
    for (const listener of listeners.get(runId) ?? []) {
      listener(event);
    }
  }

  async function execute(run: RunSummary, signal: AbortSignal): Promise<void> {
    const thread = { configurable: { thread_id: run.threadId } };
    const emitEvent = (body: BranchedEvent) => emit(run.id, body);
    try {
      emitEvent({ type: "run.started", input: run.input });
      // Evidence ids keep counting from where the conversation left off.
      const before = (await deps.graph.getState(thread)).values.evidenceCount ?? 0;
      const context: RunContext = {
        runId: run.id,
        redactor: createRedactor(deps.identity, store.redactionEntries(run.threadId), (entries) =>
          store.addRedactionEntries(run.threadId, entries),
        ),
        tools: {
          metrics: deps.metrics,
          anomalies: deps.anomalies,
          clock: deps.clock,
          nextChartId: (() => {
            let charts = 0;
            return () => `${run.id}_chart_${++charts}`;
          })(),
        },
        evidence: createEvidenceIds(before),
      };
      const stream = { context, clock: deps.clock, emit: emitEvent, signal, store };

      let budgetExhausted: Exchange["budgetExhausted"] = null;
      if (run.mode === "investigate") {
        const state = await streamRun<InvestigationStateType>(
          deps.investigation,
          { question: run.input },
          { ...stream, profile: INVESTIGATION_STREAM },
        );
        // The conversation remembers the question and the conclusion, so a
        // follow-up in chat can refer to them.
        await deps.graph.updateState(
          thread,
          {
            messages: [
              new HumanMessage(run.input),
              new AIMessage(
                state.conclusion?.summary ?? "The investigation reached no conclusion.",
              ),
            ],
            evidenceCount: context.evidence.count(),
          },
          "finalize",
        );
      } else {
        const state = await streamRun<ChatStateType>(
          deps.graph,
          { messages: [new HumanMessage(run.input)] },
          { ...stream, profile: CHAT_STREAM, threadId: run.threadId },
        );
        budgetExhausted = state.stop;
      }
      store.finishRun(run.id, "finished");
      emitEvent({ type: "run.finished", budgetExhausted });
    } catch (error) {
      if (signal.aborted || isAbortError(error)) {
        store.finishRun(run.id, "cancelled");
        emitEvent({ type: "run.cancelled" });
        return;
      }
      const failure = toAgentError(error);
      logger.error("run failed", { runId: run.id, code: failure.code, cause: String(error) });
      store.finishRun(run.id, "failed");
      emitEvent({ type: "run.failed", code: failure.code, message: failure.message });
    }
  }

  return {
    start(threadId, input, mode = "chat") {
      if (store.activeRun(threadId) !== null) {
        throw new RunConflictError();
      }
      const thread = store.getThread(threadId);
      if (thread?.title === DEFAULT_THREAD_TITLE) {
        store.renameThread(threadId, titleFrom(input));
      }
      const run = store.createRun(threadId, input, mode);
      const controller = new AbortController();
      const done = execute(run, controller.signal)
        .catch((error) => logger.error("run crashed", { runId: run.id, cause: String(error) }))
        .finally(() => {
          active.delete(run.id);
          listeners.delete(run.id);
        });
      active.set(run.id, { controller, done });
      return run;
    },

    cancel(runId) {
      const entry = active.get(runId);
      entry?.controller.abort();
      return entry !== undefined;
    },

    subscribe(runId, afterSeq, listener) {
      let lastSeq = afterSeq;
      let replaying = true;
      const buffered: RunEvent[] = [];
      const deliver = (event: RunEvent) => {
        if (event.seq > lastSeq) {
          lastSeq = event.seq;
          listener(event);
        }
      };
      // Listen first, so nothing emitted during the replay is lost.
      const live = (event: RunEvent) => (replaying ? buffered.push(event) : deliver(event));
      const set = listeners.get(runId) ?? new Set();
      if (active.has(runId)) {
        set.add(live);
        listeners.set(runId, set);
      }
      store.eventsAfter(runId, afterSeq).forEach(deliver);
      buffered.forEach(deliver);
      replaying = false;
      return () => set.delete(live);
    },

    settled: (runId) => active.get(runId)?.done ?? Promise.resolve(),
  };
}

/** A thread's exchanges, rebuilt from the stored events of its runs. */
export function threadHistory(store: RunStorePort, threadId: string): Exchange[] {
  return store.listRuns(threadId).map((run) => {
    const exchange: Exchange = {
      run,
      answer: null,
      failure: null,
      budgetExhausted: null,
      investigation: null,
    };
    for (const event of store.eventsAfter(run.id, 0)) {
      if (event.type === "message.completed") {
        exchange.answer = event.answer;
      } else if (event.type === "investigation.completed") {
        exchange.investigation = event.investigation;
      } else if (event.type === "run.failed") {
        exchange.failure = { code: event.code, message: event.message };
      } else if (event.type === "run.finished") {
        exchange.budgetExhausted = event.budgetExhausted;
      }
    }
    return exchange;
  });
}

export { isTerminalEvent };
