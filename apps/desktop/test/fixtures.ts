import type {
  DiskUsageRecord,
  DiskUsageSnapshot,
  GapKind,
  LiveSnapshot,
  LoginItemRecord,
  SeriesResponse,
  TopEntry,
} from "@/lib/ipc.ts";

export const GIB = 1024 ** 3;
export const DAY_MS = 86_400_000;
/** A fixed instant (2027-01-15 08:00 UTC) so fixtures do not depend on the clock. */
export const START = 1_800_000_000_000;

export function live(overrides: Partial<LiveSnapshot> = {}): LiveSnapshot {
  return {
    ts: START,
    cpuPct: 42.4,
    memUsed: 12 * GIB,
    memTotal: 16 * GIB,
    memPressure: 0,
    swapUsed: 0,
    load1: 1.2,
    diskFree: 200 * GIB,
    batteryPct: 80,
    onAc: true,
    thermalState: 0,
    ...overrides,
  };
}

export function seriesResponse(
  points: readonly (readonly [number, number, number])[],
  gaps: readonly { start: number; end: number; kind?: GapKind }[] = [],
): SeriesResponse {
  return {
    resolution: "raw",
    bucketMs: 1000,
    points: points.map(([ts, avg, max]) => ({ ts, avg, max })),
    gaps: gaps.map((gap) => ({ start: gap.start, end: gap.end, kind: gap.kind ?? "sleep" })),
  };
}

export function top(
  name: string,
  avg: number,
  options: { appGroup?: string; share?: number; id?: number } = {},
): TopEntry {
  return {
    identityId: options.id ?? null,
    name,
    appGroup: options.appGroup ?? null,
    avg,
    max: avg * 2,
    share: options.share ?? 0.1,
  };
}

export function loginItem(overrides: Partial<LoginItemRecord> = {}): LoginItemRecord {
  return {
    label: "com.example.helper",
    path: "/Library/LaunchAgents/com.example.helper.plist",
    kind: "userAgent",
    enabled: true,
    firstSeen: START - 30 * DAY_MS,
    isNew: false,
    ...overrides,
  };
}

export function diskEntry(path: string, overrides: Partial<DiskUsageRecord> = {}): DiskUsageRecord {
  return { path, bytes: GIB, noAccess: false, previousBytes: GIB, ...overrides };
}

export function disk(
  entries: DiskUsageRecord[],
  overrides: Partial<DiskUsageSnapshot> = {},
): DiskUsageSnapshot {
  return { ts: START, previousTs: START - DAY_MS, entries, ...overrides };
}
