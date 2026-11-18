/**
 * In-memory stand-in for `@/lib/agent-client.ts`. Install it with:
 *
 *   vi.mock("@/lib/agent-client.ts", async () => (await import("<path>/test/agent-mock.ts")).agentMock);
 */
import type {
  Anomaly,
  AnomalyKind,
  Exchange,
  ProviderSettings,
  ProviderStatus,
  ProviderTestResult,
  Report,
  ReportSchedule,
  ReportSummary,
  RunDetail,
  RunEvent,
  Thread,
} from "@mac-agent/shared";
import { vi } from "vitest";

export const UNCONFIGURED: ProviderStatus = {
  settings: null,
  usable: false,
  reason: "No model provider is configured yet.",
};

export const ANTHROPIC: ProviderStatus = {
  settings: {
    provider: "anthropic",
    baseUrl: null,
    models: { fast: "claude-haiku-5-5", reasoning: "claude-sonnet-5-5" },
  },
  usable: true,
  reason: null,
};

/** What the fake sidecar holds; tests set it up and inspect it. */
export const agentState = {
  threads: [] as Thread[],
  exchanges: {} as Record<string, Exchange[]>,
  provider: UNCONFIGURED as ProviderStatus,
  /** Events `streamRun` delivers for a run. */
  events: {} as Record<string, RunEvent[]>,
  detail: null as RunDetail | null,
  reports: [] as Report[],
  schedule: { enabled: false, weekday: 1, hour: 9 } as ReportSchedule,
  anomalies: [] as Anomaly[],
  muted: [] as AnomalyKind[],
};

export const SAMPLE_REPORT: Report = {
  id: "report_0",
  title: "Report: 2026-11-11 14:30 to 2026-11-18 14:30",
  createdAt: 1_800_000_000_000,
  fromMs: 1_799_395_200_000,
  toMs: 1_800_000_000_000,
  kind: "manual",
  facts: [
    {
      id: "cpu_avg",
      label: "Average CPU of the whole machine",
      value: 4.26,
      unit: "percent",
      delta: 1.2,
    },
    {
      id: "mem_peak",
      label: "Highest memory in use",
      value: 1_610_612_736,
      unit: "bytes",
      delta: -1_073_741_824,
    },
    {
      id: "top_cpu_1_name",
      label: "Application #1 by CPU",
      value: "Google Chrome",
      unit: "text",
      delta: null,
    },
  ],
  charts: [
    {
      id: "report_0_cpu",
      title: "CPU of the whole machine",
      metric: "cpu",
      application: null,
      fromMs: 1_799_395_200_000,
      toMs: 1_800_000_000_000,
    },
  ],
  narrative: "The machine averaged **4.3%** CPU. Google Chrome was the busiest application.",
  writtenByModel: true,
  usage: { inputTokens: 900, outputTokens: 120, costUsd: 0.003, modelCalls: 1 },
};

let counter = 0;

export const agentApi = {
  listThreads: vi.fn(async () => [...agentState.threads]),
  createThread: vi.fn(async () => {
    counter += 1;
    const thread = {
      id: `thread_${counter}`,
      title: "New conversation",
      createdAt: counter,
      updatedAt: counter,
    };
    agentState.threads.unshift(thread);
    return thread;
  }),
  renameThread: vi.fn(async (id: string, title: string) => {
    const thread = agentState.threads.find((candidate) => candidate.id === id);
    if (thread === undefined) {
      throw new Error("not found");
    }
    thread.title = title;
    return thread;
  }),
  deleteThread: vi.fn(async (id: string) => {
    agentState.threads = agentState.threads.filter((thread) => thread.id !== id);
  }),
  exchanges: vi.fn(async (threadId: string) => agentState.exchanges[threadId] ?? []),
  startRun: vi.fn(async (_threadId: string, _input: string, _mode?: string) => ({
    runId: "run_new",
  })),
  cancelRun: vi.fn(async (_runId: string) => ({ cancelled: true })),
  runDetail: vi.fn(async (_runId: string) => {
    if (agentState.detail === null) {
      throw new Error("no detail");
    }
    return agentState.detail;
  }),
  providerStatus: vi.fn(async () => agentState.provider),
  saveProvider: vi.fn(async (settings: ProviderSettings) => {
    agentState.provider = { settings, usable: true, reason: null };
    return agentState.provider;
  }),
  testProvider: vi.fn(
    async (_settings: ProviderSettings): Promise<ProviderTestResult> => ({
      ok: true,
      toolCalls: true,
      message: "Anthropic answered and can call tools.",
    }),
  ),
  reports: vi.fn(
    async (): Promise<ReportSummary[]> =>
      agentState.reports.map(({ id, title, createdAt, fromMs, toMs, kind }) => ({
        id,
        title,
        createdAt,
        fromMs,
        toMs,
        kind,
      })),
  ),
  report: vi.fn(async (id: string) => {
    const report = agentState.reports.find((candidate) => candidate.id === id);
    if (report === undefined) {
      throw new Error("not found");
    }
    return report;
  }),
  generateReport: vi.fn(async (range: { fromMs: number; toMs: number }): Promise<Report> => {
    const report = { ...SAMPLE_REPORT, id: `report_${agentState.reports.length + 1}`, ...range };
    agentState.reports.unshift(report);
    return report;
  }),
  deleteReport: vi.fn(async (id: string) => {
    agentState.reports = agentState.reports.filter((report) => report.id !== id);
  }),
  reportSchedule: vi.fn(async (): Promise<ReportSchedule> => agentState.schedule),
  saveReportSchedule: vi.fn(async (schedule: ReportSchedule) => {
    agentState.schedule = schedule;
    return schedule;
  }),
  anomalies: vi.fn(async (options: { dismissed?: boolean } = {}) =>
    agentState.anomalies.filter((anomaly) => options.dismissed === true || !anomaly.dismissed),
  ),
  dismissAnomaly: vi.fn(async (id: string) => {
    agentState.anomalies = agentState.anomalies.map((anomaly) =>
      anomaly.id === id ? { ...anomaly, dismissed: true } : anomaly,
    );
  }),
  mutedAnomalyKinds: vi.fn(async () => ({ kinds: agentState.muted })),
  muteAnomalyKinds: vi.fn(async (kinds: AnomalyKind[]) => {
    agentState.muted = kinds;
    return { kinds };
  }),
  streamRun: vi.fn(
    async (runId: string, onEvent: (event: RunEvent) => void, _signal: AbortSignal, after = 0) => {
      for (const event of agentState.events[runId] ?? []) {
        if (event.seq > after) {
          onEvent(event);
        }
      }
    },
  ),
};

export class AgentApiError extends Error {
  readonly status = 500;
}

export const agentMock = { agentApi, AgentApiError };

export function resetAgent(): void {
  counter = 0;
  agentState.threads = [];
  agentState.exchanges = {};
  agentState.provider = UNCONFIGURED;
  agentState.events = {};
  agentState.detail = null;
  agentState.reports = [];
  agentState.schedule = { enabled: false, weekday: 1, hour: 9 };
  agentState.anomalies = [];
  agentState.muted = [];
  for (const fn of Object.values(agentApi)) {
    fn.mockClear();
  }
}
