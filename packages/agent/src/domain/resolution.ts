import type { Resolution, TimeRange } from "./metrics.ts";

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** A series never has more points than this. */
export const MAX_POINTS = 2000;

const RAW_MAX_RANGE_MS = 2 * HOUR_MS;
const MINUTE_MAX_RANGE_MS = 7 * DAY_MS;
const RAW_RETENTION_MS = 48 * HOUR_MS;
const MINUTE_RETENTION_MS = 30 * DAY_MS;

/**
 * Which table answers a window; the same rule as the Rust query layer
 * (`docs/metrics-schema.md`). Length decides first, but a window that starts
 * before a table's retention falls through to the next coarser one.
 */
export function pickResolution(range: TimeRange, now: number): Resolution {
  const length = range.toMs - range.fromMs;
  if (length <= RAW_MAX_RANGE_MS && range.fromMs >= now - RAW_RETENTION_MS) {
    return "raw";
  }
  if (length <= MINUTE_MAX_RANGE_MS && range.fromMs >= now - MINUTE_RETENTION_MS) {
    return "minute";
  }
  return "hour";
}

export function nativeStep(resolution: Resolution): number {
  return resolution === "raw" ? 1 : resolution === "minute" ? MINUTE_MS : HOUR_MS;
}

/** Bucket width that keeps a series within `MAX_POINTS`, a multiple of the table's step. */
export function bucketWidth(resolution: Resolution, range: TimeRange): number {
  const step = nativeStep(resolution);
  const wanted = Math.ceil((range.toMs - range.fromMs) / MAX_POINTS);
  return Math.ceil(Math.max(wanted, step) / step) * step;
}
