import type { DiskUsage, Gap, LoginItem } from "../../domain/metrics.ts";

/**
 * A synthetic machine history: the single source for the in-memory
 * `MetricsPort` fake and for fixture `metrics.db` files, so tests and evals
 * describe a scenario once.
 */

export interface SystemValues {
  cpuPct: number | null;
  memUsed: number | null;
  memPressure: number | null;
  swapUsed: number | null;
  load1: number | null;
  diskFree: number | null;
  batteryPct: number | null;
  onAc: boolean | null;
  thermalState: number | null;
}

export interface ProcessTick {
  readonly name: string;
  readonly application: string | null;
  readonly cpu: number;
  readonly mem: number;
  readonly energy: number | null;
}

export interface Tick {
  readonly ts: number;
  readonly system: SystemValues;
  readonly processes: readonly ProcessTick[];
}

export interface History {
  readonly now: number;
  readonly ticks: readonly Tick[];
  readonly gaps: readonly Gap[];
  readonly loginItems: readonly LoginItem[];
  readonly disk: DiskUsage;
}

type Level = number | ((ts: number) => number);

export interface ProcessSpec {
  readonly name: string;
  /** Owning application; omit for a plain binary. */
  readonly application?: string;
  /** Percent of one core. */
  readonly cpu: Level;
  readonly mem: Level;
  readonly energy?: Level;
}

export interface HistorySpec {
  readonly now: number;
  /** How far back the history starts. */
  readonly durationMs: number;
  /** Sampling interval; the real collector uses 5000. */
  readonly stepMs?: number;
  readonly processes: readonly ProcessSpec[];
  /** Overrides for system values; CPU defaults to the processes' sum over 8 cores. */
  readonly system?: (ts: number) => Partial<SystemValues>;
  /** Periods without samples. */
  readonly gaps?: readonly Gap[];
  readonly loginItems?: readonly LoginItem[];
  readonly disk?: DiskUsage;
}

const CORES = 8;
const level = (value: Level, ts: number) => (typeof value === "function" ? value(ts) : value);

/** A value that is `high` inside the window and `low` outside it. */
export function during(fromMs: number, toMs: number, high: number, low: number): Level {
  return (ts) => (ts >= fromMs && ts < toMs ? high : low);
}

export function buildHistory(spec: HistorySpec): History {
  const step = spec.stepMs ?? 5000;
  const gaps = spec.gaps ?? [];
  const first = Math.ceil((spec.now - spec.durationMs) / step) * step;
  const ticks: Tick[] = [];
  for (let ts = first; ts <= spec.now; ts += step) {
    if (gaps.some((gap) => ts >= gap.start && ts < gap.end)) {
      continue;
    }
    const processes = spec.processes.map((process) => ({
      name: process.name,
      application: process.application ?? null,
      cpu: level(process.cpu, ts),
      mem: level(process.mem, ts),
      energy: process.energy === undefined ? null : level(process.energy, ts),
    }));
    const cpuSum = processes.reduce((sum, process) => sum + process.cpu, 0);
    const memSum = processes.reduce((sum, process) => sum + process.mem, 0);
    ticks.push({
      ts,
      processes,
      system: {
        cpuPct: Math.min(100, cpuSum / CORES),
        memUsed: memSum,
        memPressure: 0,
        swapUsed: 0,
        load1: cpuSum / 100,
        diskFree: 200e9,
        batteryPct: null,
        onAc: null,
        thermalState: 0,
        ...spec.system?.(ts),
      },
    });
  }
  return {
    now: spec.now,
    ticks,
    gaps,
    loginItems: spec.loginItems ?? [],
    disk: spec.disk ?? { ts: null, previousTs: null, entries: [] },
  };
}
