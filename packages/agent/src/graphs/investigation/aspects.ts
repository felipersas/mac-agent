import type { AspectId } from "@mac-agent/shared";

/** Tools the worker of each aspect may call. */
export const ASPECT_TOOLS: Record<AspectId, readonly string[]> = {
  cpu: ["top_consumers", "process_history", "system_history", "compare_windows", "list_anomalies"],
  memory: [
    "top_consumers",
    "process_history",
    "system_history",
    "compare_windows",
    "list_anomalies",
  ],
  energy: ["top_consumers", "battery_thermal_history", "process_history", "list_anomalies"],
  disk: ["disk_usage", "system_history", "list_anomalies"],
  startup: ["login_items", "list_anomalies"],
};

/** Limits of an investigation. */
export const LIMITS = {
  /** Aspects examined in parallel in the first round. */
  aspects: 3,
  /** Rounds of examination: the first, plus at most one follow-up. */
  rounds: 2,
  /** Model turns a worker gets, the last of which must be its report. */
  workerTurns: 3,
  workerToolCalls: 4,
} as const;
