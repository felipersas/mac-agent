import { HumanMessage } from "@langchain/core/messages";
import type { RunEventBody } from "@mac-agent/shared";
import { createFakeMetrics } from "../src/adapters/fakes/fake-metrics.ts";
import { createFakeClock, FAKE_IDENTITY } from "../src/adapters/fakes/fake-ports.ts";
import { buildHistory, type HistorySpec } from "../src/adapters/fakes/history.ts";
import { createScriptedModelPort, type ScriptStep } from "../src/adapters/fakes/scripted-model.ts";
import type { SqlDriver } from "../src/adapters/sql/driver.ts";
import { openNodeDatabase } from "../src/adapters/sql/node-driver.ts";
import { SqliteCheckpointer } from "../src/adapters/sqlite-checkpointer.ts";
import { createSqliteRunStore } from "../src/adapters/sqlite-run-store.ts";
import { type BudgetLimits, DEFAULT_BUDGET } from "../src/domain/budget.ts";
import { createRedactor } from "../src/domain/redaction.ts";
import { CHAT_STREAM, createChatGraph } from "../src/graphs/chat/graph.ts";
import type { ChatStateType } from "../src/graphs/chat/state.ts";
import { createEvidenceIds } from "../src/graphs/runtime/context.ts";
import { streamRun } from "../src/graphs/runtime/run-stream.ts";
import { INSPECTION_TOOLS } from "../src/tools/index.ts";
import { SCENARIO, TZ } from "./scenario.ts";

export interface HarnessOptions {
  readonly script: readonly ScriptStep[];
  readonly limits?: Partial<BudgetLimits>;
  readonly history?: HistorySpec;
  /** Reuse a database, to simulate reopening the app. */
  readonly db?: SqlDriver;
}

/** The chat graph wired to fakes: scripted model, synthetic history, in-memory `agent.db`. */
export function chatHarness(options: HarnessOptions) {
  const spec = options.history ?? SCENARIO;
  const clock = createFakeClock(spec.now, TZ);
  const db = options.db ?? openNodeDatabase(":memory:");
  const store = createSqliteRunStore(db, clock);
  const models = createScriptedModelPort(options.script);
  const metrics = createFakeMetrics(buildHistory(spec));
  const graph = createChatGraph({
    models,
    clock,
    tools: INSPECTION_TOOLS,
    limits: { ...DEFAULT_BUDGET, ...options.limits },
    checkpointer: new SqliteCheckpointer(db),
  });

  async function ask(threadId: string, input: string, signal?: AbortSignal) {
    const run = store.createRun(threadId, input);
    const events: RunEventBody[] = [];
    let charts = 0;
    const before =
      (await graph.getState({ configurable: { thread_id: threadId } })).values.evidenceCount ?? 0;
    const state = await streamRun<ChatStateType>(
      graph,
      { messages: [new HumanMessage(input)] },
      {
        context: {
          runId: run.id,
          redactor: createRedactor(FAKE_IDENTITY, store.redactionEntries(threadId), (entries) =>
            store.addRedactionEntries(threadId, entries),
          ),
          tools: { metrics, clock, nextChartId: () => `chart_${++charts}` },
          evidence: createEvidenceIds(before),
        },
        profile: CHAT_STREAM,
        clock,
        emit: (event) => events.push(event),
        threadId,
        store,
        ...(signal === undefined ? {} : { signal }),
      },
    );
    return { run, events, state, types: events.map((event) => event.type) };
  }

  return { ask, store, models, db, clock, graph, thread: () => store.createThread("Test").id };
}

export function eventsOf<T extends RunEventBody["type"]>(
  events: readonly RunEventBody[],
  type: T,
): Extract<RunEventBody, { type: T }>[] {
  return events.filter((event): event is Extract<RunEventBody, { type: T }> => event.type === type);
}
