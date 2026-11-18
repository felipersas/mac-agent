import {
  type DiskUsage,
  during,
  type Gap,
  type HistorySpec,
  type LoginItem,
  type ProcessSpec,
} from "@mac-agent/agent/eval-kit";
import {
  DAY_MS,
  type Distractor,
  faultWindow,
  HOUR_MS,
  MINUTE_MS,
  type Scenario,
} from "./scenario.ts";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
/** One sample per minute keeps a three-day history small enough to be fast. */
const STEP_MS = MINUTE_MS;

/** Mulberry32: a small seeded PRNG, the same stream for the same seed. */
/** How fast the battery empties during an energy-drain fault. */
const DRAIN_PCT_PER_HOUR = 30;

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Noise in [-1, 1] fixed by (seed, minute): a tick always gets the same value. */
function noiseAt(seed: number, ts: number): number {
  return mulberry32((seed * 1000003 + Math.floor(ts / STEP_MS)) >>> 0)() * 2 - 1;
}

/** Share of a daytime peak in effect at `ts`: quiet at night, peaking mid-afternoon. */
function diurnal(ts: number): number {
  const hour = (ts % DAY_MS) / HOUR_MS;
  return 0.15 + 0.85 * Math.max(0, Math.sin((Math.PI * (hour - 7)) / 16));
}

const BASE_APPS = [
  { app: "Google Chrome", cpu: 18, mem: 2 * GB, energy: 3, helper: true },
  { app: "Visual Studio Code", cpu: 6, mem: 1.2 * GB, energy: 1.5, helper: false },
  { app: "Slack", cpu: 4, mem: 0.8 * GB, energy: 1, helper: false },
  { app: "Spotify", cpu: 2, mem: 0.4 * GB, energy: 0.5, helper: false },
  { app: "Terminal", cpu: 1, mem: 0.1 * GB, energy: 0.2, helper: false },
] as const;

/** Nightly sleep, 02:00 to 10:00 UTC every day of the history. */
export function sleepGaps(scenario: Scenario): Gap[] {
  const gaps: Gap[] = [];
  for (let day = 0; day < scenario.days; day += 1) {
    const start = scenario.startMs + day * DAY_MS + 2 * HOUR_MS;
    gaps.push({ start, end: start + 8 * HOUR_MS, kind: "sleep" });
  }
  return gaps;
}

/** The base profile: a developer laptop with a few apps on a daily curve. */
function baseProcesses(seed: number): ProcessSpec[] {
  const rng = mulberry32(seed);
  return BASE_APPS.flatMap((base, index) => {
    const jitter = 0.8 + 0.4 * rng();
    const noiseSeed = seed + index * 101;
    const main: ProcessSpec = {
      name: base.app,
      application: base.app,
      cpu: (ts) => base.cpu * jitter * diurnal(ts) * (1 + 0.15 * noiseAt(noiseSeed, ts)),
      mem: (ts) => base.mem * jitter * (0.7 + 0.3 * diurnal(ts)),
      energy: (ts) => base.energy * jitter * diurnal(ts),
    };
    if (!base.helper) {
      return [main];
    }
    const helper: ProcessSpec = {
      name: `${base.app} Helper`,
      application: base.app,
      cpu: (ts) => 0.5 * base.cpu * jitter * diurnal(ts) * (1 + 0.15 * noiseAt(noiseSeed + 1, ts)),
      mem: (ts) => 0.5 * base.mem * jitter * (0.7 + 0.3 * diurnal(ts)),
      energy: (ts) => 0.5 * base.energy * jitter * diurnal(ts),
    };
    return [main, helper];
  });
}

/** A steadily heavy app that is present all along: the red herring. */
function distractorProcess(distractor: Distractor, seed: number): ProcessSpec {
  return {
    name: distractor.app,
    application: distractor.app,
    cpu: (ts) => distractor.cpu * (1 + 0.05 * noiseAt(seed + 500, ts)),
    mem: 3 * GB,
    energy: 4,
  };
}

/**
 * Turns a scenario into the spec the agent's `buildHistory` takes. Layers in
 * order: base profile, nightly sleep, faults, distractors. Everything is a
 * function of the scenario (seed included), so the same file gives the same
 * history every time.
 */
export function generateHistory(scenario: Scenario): HistorySpec {
  const processes: ProcessSpec[] = [...baseProcesses(scenario.seed)];
  const loginItems: LoginItem[] = [
    {
      label: "com.example.menubar",
      path: "/Users/felipe/Library/LaunchAgents/com.example.menubar.plist",
      kind: "user_agent",
      enabled: true,
      firstSeen: scenario.startMs - 30 * DAY_MS,
      isNew: false,
    },
  ];
  const disk = {
    entries: [
      { path: "/Users/felipe/Documents", bytes: 20 * GB, previousBytes: 20 * GB },
      { path: "/Users/felipe/Library/Caches", bytes: 6 * GB, previousBytes: 6 * GB },
    ],
  };
  const pressure: { fromMs: number; toMs: number; level: number }[] = [];
  const unplugged: { fromMs: number; toMs: number }[] = [];
  let diskGrowthBytes = 0;

  for (const fault of scenario.faults) {
    const span = faultWindow(fault);
    const from = span?.fromMs ?? 0;
    const to = span?.toMs ?? 0;
    switch (fault.type) {
      case "runaway_cpu":
        processes.push({
          name: fault.app,
          application: fault.app,
          cpu: during(from, to, fault.cpu, 0),
          mem: 0.6 * GB,
          energy: during(from, to, fault.cpu / 10, 0),
        });
        break;
      case "memory_leak": {
        const base = 0.3 * GB;
        processes.push({
          name: fault.app,
          application: fault.app,
          cpu: 3,
          // Grows linearly inside the window, then drops back when the app restarts.
          mem: (ts) =>
            ts >= from && ts < to
              ? base + (fault.rate_mb_per_min * MB * (ts - from)) / MINUTE_MS
              : base,
          energy: 2,
        });
        break;
      }
      case "energy_drain":
        // The drain is only visible on battery: the Mac is unplugged for the window.
        unplugged.push({ fromMs: from, toMs: to });
        processes.push({
          name: fault.app,
          application: fault.app,
          cpu: during(from, to, 5, 0),
          mem: 0.5 * GB,
          energy: during(from, to, fault.energy, 0),
        });
        break;
      case "helper_swarm":
        processes.push({ name: fault.app, application: fault.app, cpu: 2, mem: 0.3 * GB });
        for (let helper = 1; helper <= fault.helpers; helper += 1) {
          processes.push({
            name: `${fault.app} Helper ${helper}`,
            application: fault.app,
            cpu: during(from, to, fault.cpu_each, 0),
            mem: during(from, to, 0.15 * GB, 0),
            energy: during(from, to, 1, 0),
          });
        }
        break;
      case "new_login_item":
        loginItems.push({
          label: fault.label,
          path: `/Users/felipe/Library/LaunchAgents/${fault.label}.plist`,
          kind: "user_agent",
          enabled: true,
          firstSeen: from,
          isNew: true,
        });
        break;
      case "disk_growth":
        diskGrowthBytes += fault.growth_gb * GB;
        disk.entries.push({
          path: fault.path,
          bytes: 30 * GB + fault.growth_gb * GB,
          previousBytes: 30 * GB,
        });
        break;
      case "memory_pressure":
        pressure.push({ fromMs: from, toMs: to, level: fault.level });
        break;
    }
  }
  for (const distractor of scenario.distractors) {
    processes.push(distractorProcess(distractor, scenario.seed));
  }

  const diskUsage: DiskUsage = {
    ts: scenario.nowMs - HOUR_MS,
    previousTs: scenario.nowMs - 25 * HOUR_MS,
    entries: disk.entries,
  };
  return {
    now: scenario.nowMs,
    durationMs: scenario.days * DAY_MS,
    stepMs: STEP_MS,
    processes,
    gaps: sleepGaps(scenario),
    loginItems,
    disk: diskUsage,
    system: (ts) => {
      const active = pressure.find((p) => ts >= p.fromMs && ts < p.toMs);
      const battery = unplugged.find((p) => ts >= p.fromMs && ts < p.toMs);
      // The folder grew during the hour before the latest disk snapshot.
      const grown = Math.min(1, Math.max(0, (ts - (scenario.nowMs - 2 * HOUR_MS)) / HOUR_MS));
      return {
        batteryPct:
          battery === undefined
            ? 80
            : Math.max(5, 80 - ((ts - battery.fromMs) / HOUR_MS) * DRAIN_PCT_PER_HOUR),
        onAc: battery === undefined,
        thermalState: 0,
        memPressure: active === undefined ? 0 : active.level,
        diskFree: 200 * GB - grown * diskGrowthBytes,
      };
    },
  };
}
