/**
 * What the eval harness may use from the agent: the chat graph, the inspection
 * tools and the fakes. Deliberately not re-exported from `index.ts`, so an eval
 * run never loads the server or a real adapter.
 */

export { createFakeMetrics } from "./adapters/fakes/fake-metrics.ts";
export { createFakeClock, FAKE_IDENTITY } from "./adapters/fakes/fake-ports.ts";
export {
  buildHistory,
  during,
  type History,
  type HistorySpec,
  type ProcessSpec,
} from "./adapters/fakes/history.ts";
export {
  createScriptedModelPort,
  ScriptedChatModel,
  type ScriptStep,
} from "./adapters/fakes/scripted-model.ts";
export { type Candidate, detectAnomalies } from "./domain/anomalies/detectors.ts";
export { type BudgetLimits, DEFAULT_BUDGET } from "./domain/budget.ts";
export type { DiskUsage, Gap, LoginItem, MachineIdentity } from "./domain/metrics.ts";
export { createRedactor } from "./domain/redaction.ts";
export { CHAT_STREAM, type ChatGraph, createChatGraph } from "./graphs/chat/graph.ts";
export type { ChatStateType } from "./graphs/chat/state.ts";
export { createEvidenceIds, type RunContext } from "./graphs/runtime/context.ts";
export { streamRun } from "./graphs/runtime/run-stream.ts";
export { textOf } from "./llm/messages.ts";
export type { ClockPort, MetricsPort, ModelPort, ResolvedModel } from "./ports/index.ts";
export { INSPECTION_TOOLS } from "./tools/index.ts";
export { AGENT_VERSION } from "./version.ts";
