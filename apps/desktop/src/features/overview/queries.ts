import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { commands, type TopMetric } from "@/lib/ipc.ts";
import { toSeriesData } from "@/lib/metrics.ts";
import type { TimeRange } from "@/lib/range.ts";

/** Live values refresh this often while the window is visible. */
export const LIVE_REFRESH_MS = 5000;
/** Top consumers are averaged over this recent window. */
export const TOP_WINDOW_MS = 15_000;

export function useLiveSnapshot() {
  return useQuery({
    queryKey: ["overview", "live"],
    queryFn: () => commands.liveSnapshot(),
    // Pauses on its own while TanStack's focus manager reports "hidden".
    refetchInterval: LIVE_REFRESH_MS,
  });
}

/** Per-process usage over the last seconds; the page groups it by application. */
export function useTopConsumers(metric: TopMetric) {
  return useQuery({
    queryKey: ["overview", "top", metric],
    queryFn: () => {
      const toMs = Date.now();
      return commands.topConsumers({
        metric,
        groupBy: "process",
        fromMs: toMs - TOP_WINDOW_MS,
        toMs,
        limit: 200,
      });
    },
    refetchInterval: LIVE_REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}

export function useDaySeries(metric: "cpuPct" | "memUsed", range: TimeRange) {
  return useQuery({
    queryKey: ["overview", "day", metric, range.fromMs, range.toMs],
    queryFn: async () =>
      toSeriesData(
        await commands.querySeries({
          target: { kind: "system", metric },
          fromMs: range.fromMs,
          toMs: range.toMs,
        }),
      ),
    placeholderData: keepPreviousData,
  });
}
