import type { ProviderStatus } from "@mac-agent/shared";
import { unusableReason } from "./adapters/langchain-model.ts";
import type { SqlDriver } from "./adapters/sql/driver.ts";
import { createSqliteAnomalyStore } from "./adapters/sqlite-anomaly-store.ts";
import { SqliteCheckpointer } from "./adapters/sqlite-checkpointer.ts";
import { createSqliteReportStore } from "./adapters/sqlite-report-store.ts";
import { createSqliteRunStore } from "./adapters/sqlite-run-store.ts";
import { createAnomalyMonitor } from "./domain/anomalies/monitor.ts";
import { type BudgetLimits, DEFAULT_BUDGET } from "./domain/budget.ts";
import type { MachineIdentity } from "./domain/metrics.ts";
import { createReportScheduler } from "./domain/reports/schedule.ts";
import { createChatGraph } from "./graphs/chat/graph.ts";
import { createInvestigationGraph } from "./graphs/investigation/graph.ts";
import { createReportGraph, generateReport } from "./graphs/report/graph.ts";
import type { ClockPort, LoggerPort, MetricsPort, ModelPort } from "./ports/index.ts";
import type { AgentServices } from "./server/agent-routes.ts";
import { testProvider } from "./server/provider-test.ts";
import { createRunManager } from "./server/run-manager.ts";
import { INSPECTION_TOOLS } from "./tools/index.ts";

/** Event and model-call payloads older than this are dropped. */
const PAYLOAD_RETENTION_MS = 30 * 86_400_000;

export interface AgentDeps {
  /** `agent.db`, owned by the sidecar. */
  readonly db: SqlDriver;
  readonly metrics: MetricsPort;
  readonly clock: ClockPort;
  readonly identity: MachineIdentity;
  readonly logger: LoggerPort;
  /** Builds the model port once the run store (provider settings) exists. */
  readonly models: (store: AgentServices["store"]) => ModelPort;
  /** The in-memory API key of a provider. */
  readonly secret: (provider: string) => string | undefined;
  readonly limits?: BudgetLimits;
}

/**
 * Wires the agent from its ports: the single place that knows which adapter
 * fills which port. `main.ts` passes the real ones; tests pass fakes.
 */
export function createAgent(deps: AgentDeps): AgentServices {
  const store = createSqliteRunStore(deps.db, deps.clock);
  const interrupted = store.failInterruptedRuns();
  if (interrupted > 0) {
    deps.logger.warn("marked interrupted runs as failed", { count: interrupted });
  }
  store.expire(deps.clock.now() - PAYLOAD_RETENTION_MS);

  const checkpointer = new SqliteCheckpointer(deps.db);
  const models = deps.models(store);
  const investigation = createInvestigationGraph({
    models,
    clock: deps.clock,
    tools: INSPECTION_TOOLS,
  });
  const graph = createChatGraph({
    models,
    clock: deps.clock,
    tools: INSPECTION_TOOLS,
    limits: deps.limits ?? DEFAULT_BUDGET,
    checkpointer,
  });
  const anomalies = createSqliteAnomalyStore(deps.db);
  const monitor = createAnomalyMonitor({
    metrics: deps.metrics,
    store: anomalies,
    clock: deps.clock,
    logger: deps.logger,
  });
  const reports = createSqliteReportStore(deps.db);
  const reportGraph = createReportGraph({
    metrics: deps.metrics,
    anomalies,
    models,
    clock: deps.clock,
  });
  const scheduler = createReportScheduler({
    store: reports,
    clock: deps.clock,
    logger: deps.logger,
    generate: (range) => generateReport(reportGraph, range, "weekly"),
  });
  const runs = createRunManager({
    graph,
    investigation,
    store,
    metrics: deps.metrics,
    anomalies,
    clock: deps.clock,
    identity: deps.identity,
    logger: deps.logger,
  });

  return {
    store,
    runs,
    anomalies,
    reports,
    generateReport: async (range) => {
      const report = await generateReport(reportGraph, range, "manual");
      reports.save(report);
      return report;
    },
    tick: () => {
      monitor.tick();
      void scheduler.tick();
    },
    clock: deps.clock,
    providerStatus(): ProviderStatus {
      const settings = store.getProviderSettings();
      const reason = unusableReason(
        settings,
        settings === null ? undefined : deps.secret(settings.provider),
      );
      return { settings, usable: reason === null, reason };
    },
    testProvider: (settings) => testProvider(settings, deps.secret(settings.provider)),
    forgetThread: (threadId) => checkpointer.deleteThread(threadId),
  };
}
