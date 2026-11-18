import type { RunEvent, RunMode } from "@mac-agent/shared";
import { isTerminalEvent } from "@mac-agent/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { agentApi } from "@/lib/agent-client.ts";
import { useChatStore } from "./store.ts";

const THREADS = ["chat", "threads"] as const;
const exchangesKey = (threadId: string) => ["chat", "exchanges", threadId] as const;
export const PROVIDER_KEY = ["provider", "status"] as const;

export function useThreads() {
  return useQuery({ queryKey: THREADS, queryFn: agentApi.listThreads });
}

export function useExchanges(threadId: string | undefined) {
  return useQuery({
    queryKey: exchangesKey(threadId ?? ""),
    queryFn: () => agentApi.exchanges(threadId ?? ""),
    enabled: threadId !== undefined,
  });
}

export function useProviderStatus() {
  return useQuery({ queryKey: PROVIDER_KEY, queryFn: agentApi.providerStatus });
}

export function useCreateThread() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => agentApi.createThread(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: THREADS }),
  });
}

export function useRenameThread() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; title: string }) =>
      agentApi.renameThread(input.id, input.title),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: THREADS }),
  });
}

export function useDeleteThread() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (threadId: string) => agentApi.deleteThread(threadId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["chat"] }),
  });
}

/** Starts a run; the exchange list then shows it as running. */
export function useAsk(threadId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ask: string | { input: string; mode: RunMode }) =>
      typeof ask === "string"
        ? agentApi.startRun(threadId, ask)
        : agentApi.startRun(threadId, ask.input, ask.mode),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["chat"] }),
  });
}

export function useRunDetail(runId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["chat", "run", runId],
    queryFn: () => agentApi.runDetail(runId),
    enabled,
  });
}

/**
 * Feeds a run's events into the chat store: stored ones first, then live
 * ones. When the run ends, the thread's exchanges are refreshed.
 */
export function useRunStream(runId: string | null, threadId: string | undefined): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (runId === null) {
      return;
    }
    const controller = new AbortController();
    const after = useChatStore.getState().runs[runId]?.lastSeq ?? 0;
    const onEvent = (event: RunEvent) => {
      useChatStore.getState().applyEvent(event);
      if (isTerminalEvent(event)) {
        void queryClient.invalidateQueries({ queryKey: ["chat"] });
      }
    };
    void agentApi.streamRun(runId, onEvent, controller.signal, after).catch(() => {
      // The sidecar restarted or went away; the exchange list shows the outcome.
      void queryClient.invalidateQueries({ queryKey: exchangesKey(threadId ?? "") });
    });
    return () => controller.abort();
  }, [runId, threadId, queryClient]);
}
