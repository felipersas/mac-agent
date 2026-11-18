/** Time ranges shared by History, the command palette and (later) agent links. */

export const RANGE_PRESETS = [
  { id: "1h", label: "Last hour", short: "1h", ms: 3_600_000 },
  { id: "24h", label: "Last 24 hours", short: "24h", ms: 86_400_000 },
  { id: "7d", label: "Last 7 days", short: "7d", ms: 7 * 86_400_000 },
  { id: "30d", label: "Last 30 days", short: "30d", ms: 30 * 86_400_000 },
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number]["id"];
export const DEFAULT_PRESET: RangePreset = "24h";

/** Shortest window worth charting; zooming further is ignored. */
export const MIN_RANGE_MS = 60_000;

/** URL form of a range: a preset that follows the clock, or fixed bounds. */
export interface RangeSearch {
  preset?: RangePreset;
  from?: number;
  to?: number;
}

export interface TimeRange {
  readonly fromMs: number;
  readonly toMs: number;
}

function isPreset(value: unknown): value is RangePreset {
  return RANGE_PRESETS.some((preset) => preset.id === value);
}

function toTimestamp(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0
    ? Math.round(number)
    : undefined;
}

/** Keeps only a valid range from untrusted search params. */
export function parseRangeSearch(raw: Record<string, unknown>): RangeSearch {
  const from = toTimestamp(raw.from);
  const to = toTimestamp(raw.to);
  if (from !== undefined && to !== undefined && to - from >= MIN_RANGE_MS) {
    return { from, to };
  }
  return isPreset(raw.preset) ? { preset: raw.preset } : {};
}

export function presetMs(preset: RangePreset): number {
  return RANGE_PRESETS.find((candidate) => candidate.id === preset)?.ms ?? 86_400_000;
}

/** Fixed bounds win; otherwise the preset (24 hours by default) ending at `now`. */
export function resolveRange(search: RangeSearch, now: number): TimeRange {
  if (search.from !== undefined && search.to !== undefined) {
    return { fromMs: search.from, toMs: search.to };
  }
  return { fromMs: now - presetMs(search.preset ?? DEFAULT_PRESET), toMs: now };
}

export function activePreset(search: RangeSearch): RangePreset | null {
  if (search.from !== undefined && search.to !== undefined) {
    return null;
  }
  return search.preset ?? DEFAULT_PRESET;
}
