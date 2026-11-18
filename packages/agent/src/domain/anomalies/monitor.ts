import type { Anomaly } from "@mac-agent/shared";
import type { AnomalyStorePort, ClockPort, LoggerPort, MetricsPort } from "../../ports/index.ts";
import { DEFAULT_DETECTORS, type DetectorConfig, detectAnomalies } from "./detectors.ts";

export interface AnomalyMonitor {
  /** One detection pass. Safe to call at any rate; meant for once a minute. */
  tick(): { opened: Anomaly[]; closed: Anomaly[] };
}

/**
 * Runs the detectors against recorded history and keeps the anomaly records
 * current. Works with no model configured.
 */
export function createAnomalyMonitor(deps: {
  metrics: MetricsPort;
  store: AnomalyStorePort;
  clock: ClockPort;
  logger: LoggerPort;
  config?: DetectorConfig;
}): AnomalyMonitor {
  return {
    tick() {
      const now = deps.clock.now();
      try {
        // Without a fresh sample there is nothing to judge (paused, or not collecting):
        // leave open anomalies as they are instead of closing them on missing data.
        const latest = deps.metrics.latestSystem();
        if (latest === null || now - latest.ts > 120_000) {
          return { opened: [], closed: [] };
        }
        const candidates = detectAnomalies(deps.metrics, now, deps.config ?? DEFAULT_DETECTORS);
        const result = deps.store.reconcile(candidates, now);
        for (const anomaly of result.opened) {
          deps.logger.info("anomaly opened", { kind: anomaly.kind, severity: anomaly.severity });
        }
        return result;
      } catch (error) {
        deps.logger.warn("anomaly detection failed", { cause: String(error) });
        return { opened: [], closed: [] };
      }
    },
  };
}
