import { keepPreviousData, queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { commands, type SeriesTarget, type TopMetric } from "@/lib/ipc.ts";
import { toSeriesData } from "@/lib/metrics.ts";
import type { TimeRange } from "@/lib/range.ts";

/** `undefined` disables the query, for an optional second series. */
function seriesQuery(target: SeriesTarget | undefined, range: TimeRange) {
  const identity = JSON.stringify(target ?? null);
  return queryOptions({
    queryKey: ["history", "series", identity, range.fromMs, range.toMs],
    queryFn:
      target === undefined
        ? skipToken
        : async () =>
            toSeriesData(
              await commands.querySeries({ target, fromMs: range.fromMs, toMs: range.toMs }),
            ),
    // Zooming keeps the old chart on screen until the new range arrives, but
    // never shows one series' data under another's name.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === identity ? previous : undefined,
  });
}

export function useSeries(target: SeriesTarget | undefined, range: TimeRange) {
  return useQuery(seriesQuery(target, range));
}

/** Applications ranked over exactly the selected range. */
export function useBreakdown(metric: TopMetric, range: TimeRange) {
  return useQuery({
    queryKey: ["history", "breakdown", metric, range.fromMs, range.toMs],
    queryFn: () =>
      commands.topConsumers({
        metric,
        groupBy: "appGroup",
        fromMs: range.fromMs,
        toMs: range.toMs,
        limit: 15,
      }),
    placeholderData: keepPreviousData,
  });
}

export function useLoginItems() {
  return useQuery({
    queryKey: ["history", "login-items"],
    queryFn: () => commands.listLoginItems(),
  });
}

export function useDiskUsage() {
  return useQuery({ queryKey: ["history", "disk"], queryFn: () => commands.diskUsage() });
}
