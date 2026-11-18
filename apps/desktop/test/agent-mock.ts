/**
 * In-memory stand-in for `@/lib/agent-client.ts`. Install it with:
 *
 *   vi.mock("@/lib/agent-client.ts", async () => (await import("<path>/test/agent-mock.ts")).agentMock);
 */
import type {
  Exchange,
  ProviderSettings,
  ProviderStatus,
  ProviderTestResult,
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
  for (const fn of Object.values(agentApi)) {
    fn.mockClear();
  }
}
