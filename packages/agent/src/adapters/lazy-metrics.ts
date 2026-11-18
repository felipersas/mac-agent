import type { MetricsPort } from "../ports/index.ts";

/**
 * Opens the metrics source on first use and retries after a failure. The
 * collector creates `metrics.db` on its own schedule, so it may not exist yet
 * when the sidecar starts.
 */
export function createLazyMetrics(open: () => MetricsPort): MetricsPort {
  let metrics: MetricsPort | null = null;
  const get = (): MetricsPort => {
    metrics ??= open();
    return metrics;
  };
  return {
    topConsumers: (query) => get().topConsumers(query),
    series: (target, range) => get().series(target, range),
    latestSystem: () => get().latestSystem(),
    loginItems: () => get().loginItems(),
    diskUsage: () => get().diskUsage(),
    applications: () => get().applications(),
    dataRange: () => get().dataRange(),
  };
}
