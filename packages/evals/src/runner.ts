import { HumanMessage } from "@langchain/core/messages";
import { MemorySaver } from "@langchain/langgraph";
import {
  buildHistory,
  CHAT_STREAM,
  type ChatStateType,
  type ClockPort,
  createChatGraph,
  createEvidenceIds,
  createFakeClock,
  createFakeMetrics,
  createRedactor,
  DEFAULT_BUDGET,
  FAKE_IDENTITY,
  INSPECTION_TOOLS,
  type MetricsPort,
  type ModelPort,
  streamRun,
} from "@mac-agent/agent/eval-kit";
import type { Answer, RunEventBody } from "@mac-agent/shared";
import { generateHistory } from "./generator.ts";
import { SCENARIO_TIME_ZONE, type Scenario } from "./scenario.ts";

/**
 * Runs scenarios against a graph on fake ports only: the history is generated,
 * the metrics and clock are fakes, and the model comes from `modelFor`. A
 * failed run is recorded with its error; it never stops the suite.
 */

export interface GraphInput {
  readonly question: string;
  readonly metrics: MetricsPort;
  readonly clock: ClockPort;
  readonly models: ModelPort;
}

export interface GraphUsage {
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Null when any model call has no known price, or nothing was called. */
  readonly costUsd: number | null;
}

export interface GraphResult {
  readonly answer: Answer | null;
  readonly events: RunEventBody[];
  readonly usage: GraphUsage;
  readonly durationMs: number;
  readonly error?: string;
}

export type GraphUnderTest = (input: GraphInput) => Promise<GraphResult>;

type UsageEvent = Extract<RunEventBody, { type: "usage" }>;

/** Usage of one run, counted from its events. */
export function usageOf(events: readonly RunEventBody[]): GraphUsage {
  const usages = events.filter((event): event is UsageEvent => event.type === "usage");
  const costs = usages.map((event) => event.usage.costUsd);
  return {
    modelCalls: events.filter((event) => event.type === "step.started" && event.step === "agent")
      .length,
    toolCalls: events.filter((event) => event.type === "tool.called").length,
    inputTokens: usages.reduce((sum, event) => sum + event.usage.inputTokens, 0),
    outputTokens: usages.reduce((sum, event) => sum + event.usage.outputTokens, 0),
    costUsd:
      costs.length === 0 || costs.some((cost) => cost === null)
        ? null
        : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0),
  };
}

const NO_USAGE: GraphUsage = {
  modelCalls: 0,
  toolCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  costUsd: null,
};

/** Nothing is persisted in an eval run; these are the only store calls the graph makes. */
const EVAL_STORE = {
  recordModelCall: () => "eval-call",
  recordUsage: () => {},
};

/** The chat graph on fakes: the same wiring as the agent's own harness. */
export const chatGraph: GraphUnderTest = async ({ question, metrics, clock, models }) => {
  const started = performance.now();
  const events: RunEventBody[] = [];
  let charts = 0;
  try {
    const graph = createChatGraph({
      models,
      clock,
      tools: INSPECTION_TOOLS,
      limits: DEFAULT_BUDGET,
      checkpointer: new MemorySaver(),
    });
    const state = await streamRun<ChatStateType>(
      graph,
      { messages: [new HumanMessage(question)] },
      {
        context: {
          runId: "eval-run",
          redactor: createRedactor(FAKE_IDENTITY),
          tools: { metrics, clock, nextChartId: () => `chart_${++charts}` },
          evidence: createEvidenceIds(),
        },
        profile: CHAT_STREAM,
        clock,
        emit: (event) => events.push(event),
        threadId: "eval-run",
        store: EVAL_STORE,
      },
    );
    return {
      answer: state.answer,
      events,
      usage: usageOf(events),
      durationMs: performance.now() - started,
    };
  } catch (error) {
    return {
      answer: null,
      events,
      usage: usageOf(events),
      durationMs: performance.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

/** Registered graphs, by suite name. A later graph registers here. */
export const GRAPHS: Readonly<Record<string, GraphUnderTest>> = { chat: chatGraph };

export interface RunOptions {
  readonly scenarios: readonly Scenario[];
  readonly graph: GraphUnderTest;
  readonly trials: number;
  readonly concurrency?: number;
  /** A fresh model port for each run, so scripted models do not share replies. */
  readonly modelFor: (scenario: Scenario, trial: number) => ModelPort;
}

export interface RunRecord {
  readonly scenario: Scenario;
  readonly trial: number;
  /** Every application in the run's history: the candidates for blame. */
  readonly apps: readonly string[];
  readonly output: GraphResult;
}

/** Maps with at most `limit` tasks in flight; results keep the input order. */
async function mapWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function runSuite(options: RunOptions): Promise<RunRecord[]> {
  const jobs = options.scenarios.flatMap((scenario) =>
    Array.from({ length: options.trials }, (_, index) => ({ scenario, trial: index + 1 })),
  );
  return mapWithLimit(jobs, options.concurrency ?? 4, async ({ scenario, trial }) => {
    const spec = generateHistory(scenario);
    const metrics = createFakeMetrics(buildHistory(spec));
    const clock = createFakeClock(spec.now, SCENARIO_TIME_ZONE);
    let output: GraphResult;
    try {
      output = await options.graph({
        question: scenario.question,
        metrics,
        clock,
        models: options.modelFor(scenario, trial),
      });
    } catch (error) {
      output = {
        answer: null,
        events: [],
        usage: NO_USAGE,
        durationMs: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    return { scenario, trial, apps: metrics.applications(), output };
  });
}
