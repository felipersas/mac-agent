/** Domain types for recorded metrics. Timestamps are UTC epoch milliseconds. */

export interface TimeRange {
  readonly fromMs: number;
  readonly toMs: number;
}

export type Resolution = "raw" | "minute" | "hour";

export type SystemMetric =
  | "cpuPct"
  | "memUsed"
  | "memPressure"
  | "swapUsed"
  | "load1"
  | "diskFree"
  | "batteryPct"
  | "onAc"
  | "thermalState";

export type ProcessMetric = "cpu" | "memory" | "energy";

export type SeriesTarget =
  | { readonly kind: "system"; readonly metric: SystemMetric }
  | { readonly kind: "app"; readonly application: string; readonly metric: ProcessMetric }
  | { readonly kind: "allProcesses"; readonly metric: ProcessMetric };

export interface SeriesPoint {
  readonly ts: number;
  readonly avg: number;
  readonly max: number;
}

export type GapKind = "sleep" | "paused" | "stopped";

export interface Gap {
  readonly start: number;
  readonly end: number;
  readonly kind: GapKind;
}

export interface Series {
  readonly resolution: Resolution;
  /** Width of one point; 0 for individual raw samples. */
  readonly bucketMs: number;
  readonly points: readonly SeriesPoint[];
  readonly gaps: readonly Gap[];
}

export interface TopEntry {
  readonly name: string;
  /** Average over every tick in the range; ticks without the entry count as 0. */
  readonly avg: number;
  /** Null for energy, whose maximum is not tracked. */
  readonly max: number | null;
  /** Fraction (0..1) of everything recorded for the metric. */
  readonly share: number;
}

export interface TopQuery {
  readonly metric: ProcessMetric;
  readonly groupBy: "application" | "process";
  readonly range: TimeRange;
  readonly limit: number;
}

export interface SystemSnapshot {
  readonly ts: number;
  readonly cpuPct: number | null;
  readonly memUsed: number | null;
  readonly memPressure: number | null;
  readonly swapUsed: number | null;
  readonly load1: number | null;
  readonly diskFree: number | null;
  readonly batteryPct: number | null;
  readonly onAc: boolean | null;
  readonly thermalState: number | null;
}

export interface LoginItem {
  readonly label: string;
  readonly path: string;
  readonly kind: string;
  readonly enabled: boolean;
  readonly firstSeen: number;
  /** First seen after the very first snapshot. */
  readonly isNew: boolean;
}

export interface DiskEntry {
  readonly path: string;
  /** Null when the folder could not be measured. */
  readonly bytes: number | null;
  readonly previousBytes: number | null;
}

export interface DiskUsage {
  readonly ts: number | null;
  readonly previousTs: number | null;
  readonly entries: readonly DiskEntry[];
}

/** First and last recorded sample, or null when nothing was ever recorded. */
export interface DataRange {
  readonly firstTs: number;
  readonly lastTs: number;
}

/** Facts about this Mac that must never reach a model. */
export interface MachineIdentity {
  readonly userName: string;
  readonly homeDir: string;
  readonly hostNames: readonly string[];
  readonly serialNumber: string | null;
}
