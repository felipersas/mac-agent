import type { AnomalyKind, ReportSchedule } from "@mac-agent/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentApi } from "@/lib/agent-client.ts";

const REPORTS = ["reports"] as const;
const ANOMALIES = ["anomalies"] as const;

export function useReports() {
  return useQuery({ queryKey: [...REPORTS, "list"], queryFn: agentApi.reports });
}

export function useReport(id: string | undefined) {
  return useQuery({
    queryKey: [...REPORTS, "one", id],
    queryFn: () => agentApi.report(id ?? ""),
    enabled: id !== undefined,
  });
}

export function useGenerateReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (range: { fromMs: number; toMs: number }) => agentApi.generateReport(range),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REPORTS }),
  });
}

export function useDeleteReport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => agentApi.deleteReport(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REPORTS }),
  });
}

export function useReportSchedule() {
  return useQuery({ queryKey: [...REPORTS, "schedule"], queryFn: agentApi.reportSchedule });
}

export function useSaveReportSchedule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (schedule: ReportSchedule) => agentApi.saveReportSchedule(schedule),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...REPORTS, "schedule"] }),
  });
}

export function useAnomalies(includeDismissed: boolean) {
  return useQuery({
    queryKey: [...ANOMALIES, "list", includeDismissed],
    queryFn: () => agentApi.anomalies({ dismissed: includeDismissed }),
    refetchInterval: 30_000,
  });
}

export function useMutedKinds() {
  return useQuery({ queryKey: [...ANOMALIES, "muted"], queryFn: agentApi.mutedAnomalyKinds });
}

export function useDismissAnomaly() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => agentApi.dismissAnomaly(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ANOMALIES }),
  });
}

export function useMuteKinds() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kinds: AnomalyKind[]) => agentApi.muteAnomalyKinds(kinds),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ANOMALIES }),
  });
}

/** Opens a new conversation that investigates an anomaly. */
export function useInvestigateAnomaly() {
  return useMutation({
    mutationFn: async (question: string) => {
      const thread = await agentApi.createThread();
      await agentApi.startRun(thread.id, question, "investigate");
      return thread.id;
    },
  });
}
