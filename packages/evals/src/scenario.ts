import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/**
 * Every scenario history starts here, at midnight UTC. Scenario times are UTC
 * so that "day3 14:00" means the same instant on every machine.
 */
export const HISTORY_START_MS = Date.UTC(2026, 10, 16);
export const SCENARIO_TIME_ZONE = "UTC";

/** Unknown keys are errors: a misspelt `must_mention` must not be dropped silently. */
const strictObject = <Shape extends z.ZodRawShape>(shape: Shape) => z.object(shape).strict();

const timeSchema = z
  .string()
  .regex(/^day[1-9]\d* ([01]\d|2[0-3]):[0-5]\d$/, "expected 'dayN HH:mm', e.g. 'day3 14:00'");
const durationSchema = z
  .string()
  .regex(/^[1-9]\d*[mh]$/, "expected a duration such as '30m' or '3h'");
const positive = z.number().positive();

const runawayCpu = strictObject({
  type: z.literal("runaway_cpu"),
  app: z.string().min(1),
  start: timeSchema,
  duration: durationSchema,
  cpu: positive.default(400),
});
const memoryLeak = strictObject({
  type: z.literal("memory_leak"),
  app: z.string().min(1),
  start: timeSchema,
  duration: durationSchema,
  rate_mb_per_min: positive,
});
const energyDrain = strictObject({
  type: z.literal("energy_drain"),
  app: z.string().min(1),
  start: timeSchema,
  duration: durationSchema,
  energy: positive.default(60),
});
const helperSwarm = strictObject({
  type: z.literal("helper_swarm"),
  app: z.string().min(1),
  start: timeSchema,
  duration: durationSchema,
  helpers: z.number().int().min(2).default(8),
  cpu_each: positive.default(15),
});
const newLoginItem = strictObject({
  type: z.literal("new_login_item"),
  label: z.string().min(1),
  start: timeSchema,
});
const diskGrowth = strictObject({
  type: z.literal("disk_growth"),
  path: z.string().min(1),
  growth_gb: positive,
});
const memoryPressure = strictObject({
  type: z.literal("memory_pressure"),
  start: timeSchema,
  duration: durationSchema,
  // The collector's scale: 1 warning, 2 critical (0 is normal).
  level: z.number().int().min(1).max(2).default(2),
});

const faultSchema = z.discriminatedUnion("type", [
  runawayCpu,
  memoryLeak,
  energyDrain,
  helperSwarm,
  newLoginItem,
  diskGrowth,
  memoryPressure,
]);

const distractorSchema = strictObject({
  type: z.literal("heavy_but_expected"),
  app: z.string().min(1),
  cpu: positive.default(120),
});

const scenarioSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "expected kebab-case, e.g. memory-leak-obvious"),
    seed: z.number().int(),
    history: strictObject({
      days: z.number().int().min(1).max(14),
      profile: z.literal("developer-laptop"),
    }),
    faults: z.array(faultSchema).default([]),
    distractors: z.array(distractorSchema).default([]),
    question: z.string().min(1),
    expect: strictObject({
      culprit: z.array(z.string().min(1)).default([]),
      window: z
        .object({
          start: timeSchema,
          end: timeSchema,
          min_overlap: z.number().min(0).max(1).default(0.5),
        })
        .optional(),
      must_mention: z.array(z.string().min(1)).default([]),
      must_not_blame: z.array(z.string().min(1)).default([]),
      healthy: z.boolean().default(false),
    }),
  })
  .superRefine((scenario, ctx) => {
    const { expect, faults, history } = scenario;
    if (expect.healthy && expect.culprit.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["expect", "culprit"],
        message: "a healthy scenario has no culprit; remove expect.culprit or set healthy to false",
      });
    }
    if (expect.healthy && faults.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["faults"],
        message: "a healthy scenario injects no faults; remove them or set expect.healthy to false",
      });
    }
    if (!expect.healthy && expect.culprit.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["expect", "culprit"],
        message: "a non-healthy scenario needs at least one expected culprit",
      });
    }
    const days = history.days;
    const checkTime = (value: string, path: (string | number)[]) => {
      const day = Number(/^day(\d+)/.exec(value)?.[1]);
      if (day > days) {
        ctx.addIssue({
          code: "custom",
          path,
          message: `${value} is after the end of the ${days}-day history`,
        });
      }
    };
    for (const [index, fault] of faults.entries()) {
      if ("start" in fault) {
        checkTime(fault.start, ["faults", index, "start"]);
      }
    }
    if (expect.window !== undefined) {
      checkTime(expect.window.start, ["expect", "window", "start"]);
      checkTime(expect.window.end, ["expect", "window", "end"]);
      if (parseTime(expect.window.end) <= parseTime(expect.window.start)) {
        ctx.addIssue({
          code: "custom",
          path: ["expect", "window", "end"],
          message: "the window must end after it starts",
        });
      }
    }
  });

export type Fault = z.infer<typeof faultSchema>;
export type Distractor = z.infer<typeof distractorSchema>;

export interface TimeWindow {
  readonly fromMs: number;
  readonly toMs: number;
  readonly minOverlap: number;
}

/** A scenario as the harness uses it: validated YAML plus resolved times. */
export interface Scenario {
  readonly id: string;
  readonly file: string;
  readonly seed: number;
  readonly days: number;
  readonly profile: "developer-laptop";
  readonly faults: readonly Fault[];
  readonly distractors: readonly Distractor[];
  readonly question: string;
  readonly culprit: readonly string[];
  readonly mustMention: readonly string[];
  readonly mustNotBlame: readonly string[];
  readonly healthy: boolean;
  /** The expected window, or null when the scenario does not grade time. */
  readonly window: TimeWindow | null;
  readonly startMs: number;
  /** The scenario's "now": the end of the last day of history. */
  readonly nowMs: number;
}

/** `dayN HH:mm` to epoch ms, relative to the history start. */
export function parseTime(value: string): number {
  const match = /^day(\d+) (\d{2}):(\d{2})$/.exec(value);
  if (match === null) {
    throw new Error(`not a scenario time: ${value}`);
  }
  const [, day = "1", hours = "0", minutes = "0"] = match;
  return (
    HISTORY_START_MS +
    (Number(day) - 1) * DAY_MS +
    Number(hours) * HOUR_MS +
    Number(minutes) * MINUTE_MS
  );
}

/** `30m` or `3h` to milliseconds. */
export function parseDuration(value: string): number {
  const match = /^(\d+)([mh])$/.exec(value);
  if (match === null) {
    throw new Error(`not a duration: ${value}`);
  }
  const [, amount = "0", unit] = match;
  return Number(amount) * (unit === "h" ? HOUR_MS : MINUTE_MS);
}

/** The time span a fault is declared to affect, or null when it has none. */
export function faultWindow(fault: Fault): { fromMs: number; toMs: number } | null {
  switch (fault.type) {
    case "disk_growth":
      return null;
    case "new_login_item": {
      const fromMs = parseTime(fault.start);
      return { fromMs, toMs: fromMs + MINUTE_MS };
    }
    default: {
      const fromMs = parseTime(fault.start);
      return { fromMs, toMs: fromMs + parseDuration(fault.duration) };
    }
  }
}

function toScenario(file: string, parsed: z.infer<typeof scenarioSchema>): Scenario {
  const startMs = HISTORY_START_MS;
  const window =
    parsed.expect.window === undefined
      ? null
      : {
          fromMs: parseTime(parsed.expect.window.start),
          toMs: parseTime(parsed.expect.window.end),
          minOverlap: parsed.expect.window.min_overlap,
        };
  return {
    id: parsed.id,
    file,
    seed: parsed.seed,
    days: parsed.history.days,
    profile: parsed.history.profile,
    faults: parsed.faults,
    distractors: parsed.distractors,
    question: parsed.question,
    culprit: parsed.expect.culprit,
    mustMention: parsed.expect.must_mention,
    mustNotBlame: parsed.expect.must_not_blame,
    healthy: parsed.expect.healthy,
    window,
    startMs,
    nowMs: startMs + parsed.history.days * DAY_MS,
  };
}

/** Validates a scenario object; errors name the file and the field. */
export function parseScenario(file: string, raw: unknown): Scenario {
  const result = scenarioSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const field = issue.path.length === 0 ? "(root)" : issue.path.map(String).join(".");
      return `${file}: ${field}: ${issue.message}`;
    });
    throw new Error(problems.join("\n"));
  }
  return toScenario(file, result.data);
}

/** Loads one scenario YAML file. */
export function loadScenario(file: string): Scenario {
  let raw: unknown;
  try {
    raw = parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file}: invalid YAML: ${error instanceof Error ? error.message : error}`);
  }
  return parseScenario(file, raw);
}

/** Loads every `*.yaml` scenario of a suite directory, in file-name order. */
export function loadSuite(directory: string): Scenario[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => loadScenario(join(directory, name)));
}
