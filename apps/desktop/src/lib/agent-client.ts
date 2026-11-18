/**
 * Client of the agent sidecar's run API. The address and token come from the
 * Rust core on every call, because the sidecar gets new ones when it restarts.
 */
import {
  type Anomaly,
  type AnomalyKind,
  type Exchange,
  type ProviderSettings,
  type ProviderStatus,
  type ProviderTestResult,
  type Report,
  type ReportSchedule,
  type ReportSummary,
  type RunDetail,
  type RunEvent,
  type RunMode,
  runEventSchema,
  type Thread,
  type UsageReport,
} from "@mac-agent/shared";
import { commands } from "./ipc.ts";
import { createSseParser } from "./sse.ts";

export class AgentApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AgentApiError";
    this.status = status;
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const endpoint = await commands.getSidecarEndpoint();
  const response = await fetch(endpoint.baseUrl + path, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${endpoint.token}`,
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new AgentApiError(
      response.status,
      detail?.message ?? `The agent returned ${response.status}.`,
    );
  }
  return response;
}

async function json<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await request(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const agentApi = {
  listThreads: () => json<Thread[]>("/threads"),
  createThread: () => json<Thread>("/threads", "POST", {}),
  renameThread: (id: string, title: string) => json<Thread>(`/threads/${id}`, "PATCH", { title }),
  deleteThread: (id: string) => json<void>(`/threads/${id}`, "DELETE"),
  exchanges: (threadId: string) => json<Exchange[]>(`/threads/${threadId}/exchanges`),
  startRun: (threadId: string, input: string, mode: RunMode = "chat") =>
    json<{ runId: string }>(`/threads/${threadId}/runs`, "POST", { input, mode }),
  anomalies: (options: { open?: boolean; dismissed?: boolean } = {}) =>
    json<Anomaly[]>(
      `/anomalies?open=${options.open === true ? 1 : 0}&dismissed=${options.dismissed === true ? 1 : 0}`,
    ),
  dismissAnomaly: (id: string) => json<void>(`/anomalies/${id}/dismiss`, "POST"),
  mutedAnomalyKinds: () => json<{ kinds: AnomalyKind[] }>("/anomalies/muted"),
  muteAnomalyKinds: (kinds: AnomalyKind[]) =>
    json<{ kinds: AnomalyKind[] }>("/anomalies/muted", "PUT", { kinds }),
  cancelRun: (runId: string) => json<{ cancelled: boolean }>(`/runs/${runId}/cancel`, "POST"),
  runDetail: (runId: string) => json<RunDetail>(`/runs/${runId}`),
  providerStatus: () => json<ProviderStatus>("/provider"),
  saveProvider: (settings: ProviderSettings) => json<ProviderStatus>("/provider", "PUT", settings),
  testProvider: (settings: ProviderSettings) =>
    json<ProviderTestResult>("/providers/test", "POST", settings),
  usage: () => json<UsageReport>("/usage"),
  reports: () => json<ReportSummary[]>("/reports"),
  report: (id: string) => json<Report>(`/reports/${id}`),
  generateReport: (range: { fromMs: number; toMs: number }) =>
    json<Report>("/reports", "POST", range),
  deleteReport: (id: string) => json<void>(`/reports/${id}`, "DELETE"),
  reportSchedule: () => json<ReportSchedule>("/reports/schedule"),
  saveReportSchedule: (schedule: ReportSchedule) =>
    json<ReportSchedule>("/reports/schedule", "PUT", schedule),

  /**
   * Reads a run's events to the end: stored ones first, then live ones.
   * Resolves when the stream closes; aborting the signal stops it quietly.
   */
  async streamRun(
    runId: string,
    onEvent: (event: RunEvent) => void,
    signal: AbortSignal,
    after = 0,
  ): Promise<void> {
    const response = await request(`/runs/${runId}/events?after=${after}`, { signal });
    const reader = response.body?.getReader();
    if (reader === undefined) {
      return;
    }
    const decoder = new TextDecoder();
    const parser = createSseParser((data) => {
      const event = runEventSchema.safeParse(JSON.parse(data));
      if (event.success) {
        onEvent(event.data);
      }
    });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          return;
        }
        parser.push(decoder.decode(value, { stream: true }));
      }
    } catch (error) {
      if (!signal.aborted) {
        throw error;
      }
    }
  },
};
