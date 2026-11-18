/**
 * Ports: everything the agent needs from the outside world. Graphs and tools
 * depend only on these interfaces; `adapters/` implements them for the real
 * machine and `adapters/fakes/` for tests and evals.
 *
 * `ActionPort` (approved-actions) and `MemoryPort` (baseline-memory) are added
 * by the changes that introduce them.
 */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type {
  Anomaly,
  AnomalyKind,
  ModelCall,
  ModelRole,
  ProviderSettings,
  Report,
  ReportSchedule,
  ReportSummary,
  RunEvent,
  RunEventBody,
  RunMode,
  RunStatus,
  RunSummary,
  Thread,
  Usage,
  UsageReport,
} from "@mac-agent/shared";
import type { Candidate } from "../domain/anomalies/detectors.ts";
import type {
  DataRange,
  DiskUsage,
  LoginItem,
  MachineIdentity,
  Series,
  SeriesTarget,
  SystemSnapshot,
  TimeRange,
  TopEntry,
  TopQuery,
} from "../domain/metrics.ts";

/** Recorded history, read-only. */
export interface MetricsPort {
  topConsumers(query: TopQuery): TopEntry[];
  series(target: SeriesTarget, range: TimeRange): Series;
  /** The newest system sample, or null when nothing was recorded yet. */
  latestSystem(): SystemSnapshot | null;
  loginItems(): LoginItem[];
  diskUsage(): DiskUsage;
  /** Every application name seen in history. */
  applications(): string[];
  dataRange(): DataRange | null;
}

/** The machine itself, beyond what the collector records. */
export interface SystemPort {
  identity(): MachineIdentity;
}

export interface AnomalyFilter {
  /** Only anomalies whose condition still holds. */
  readonly open?: boolean;
  /** Include dismissed ones (left out by default). */
  readonly includeDismissed?: boolean;
  /** Only anomalies active at or after this time. */
  readonly since?: number;
}

/** Anomalies found by the detectors, with their lifecycle. */
export interface AnomalyStorePort {
  /**
   * Applies one detection pass: a condition seen again extends its anomaly,
   * one that ended recently is reopened, a new one is opened, and open
   * anomalies no longer detected are closed.
   */
  reconcile(
    candidates: readonly Candidate[],
    now: number,
  ): { opened: Anomaly[]; closed: Anomaly[] };
  list(filter?: AnomalyFilter): Anomaly[];
  get(id: string): Anomaly | null;
  dismiss(id: string): boolean;
  mutedKinds(): AnomalyKind[];
  setMutedKinds(kinds: readonly AnomalyKind[]): void;
}

/** Saved reports and the weekly schedule. */
export interface ReportStorePort {
  save(report: Report): void;
  list(): ReportSummary[];
  get(id: string): Report | null;
  delete(id: string): boolean;
  schedule(): ReportSchedule;
  setSchedule(schedule: ReportSchedule): void;
  /** When the next scheduled report is due, if one has been planned. */
  nextRunAt(): number | null;
  setNextRunAt(at: number | null): void;
}

/** Structured local diagnostics. Never receives secrets or model payloads. */
export interface LoggerPort {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface ClockPort {
  now(): number;
  /** IANA name of the user's time zone. */
  timeZone(): string;
}

/** A configured chat model plus what to call it in records. */
export interface ResolvedModel {
  readonly model: BaseChatModel;
  readonly provider: string;
  readonly name: string;
}

export interface ModelPort {
  /** Throws an `AgentError("unconfigured")` when no usable provider is set. */
  get(role: ModelRole): ResolvedModel;
}

export interface NewModelCall {
  readonly runId: string;
  readonly provider: string;
  readonly model: string;
  /** Exactly what is sent to the provider. */
  readonly payload: unknown;
}

export interface RedactionEntry {
  readonly placeholder: string;
  readonly value: string;
}

/** An event body, optionally tagged with the parallel branch that produced it. */
export type BranchedEvent = RunEventBody & { readonly branch?: string };

/** Durable state of threads and runs (`agent.db`). */
export interface RunStorePort {
  createThread(title: string): Thread;
  listThreads(): Thread[];
  getThread(id: string): Thread | null;
  renameThread(id: string, title: string): Thread | null;
  /** Removes the thread with its runs, events, model calls and redaction map. */
  deleteThread(id: string): boolean;

  createRun(threadId: string, input: string, mode?: RunMode): RunSummary;
  getRun(id: string): RunSummary | null;
  listRuns(threadId: string): RunSummary[];
  activeRun(threadId: string): RunSummary | null;
  finishRun(id: string, status: Exclude<RunStatus, "running">): void;
  /** Marks runs left `running` by a previous process as failed. */
  failInterruptedRuns(): number;

  /** Appends an event, assigning the next sequence number. */
  appendEvent(runId: string, body: BranchedEvent): RunEvent;
  eventsAfter(runId: string, seq: number): RunEvent[];

  recordModelCall(call: NewModelCall): string;
  recordUsage(modelCallId: string, usage: Usage): void;
  modelCalls(runId: string): ModelCall[];
  usageReport(range: TimeRange): UsageReport;

  redactionEntries(threadId: string): RedactionEntry[];
  addRedactionEntries(threadId: string, entries: readonly RedactionEntry[]): void;

  getProviderSettings(): ProviderSettings | null;
  setProviderSettings(settings: ProviderSettings): void;

  /** Drops event and model-call payloads older than `beforeMs`. */
  expire(beforeMs: number): void;
}
