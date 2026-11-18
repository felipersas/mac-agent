import type { TimeRange } from "./metrics.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "./resolution.ts";

/**
 * Turns what a person (or the model) says about time into exact bounds in the
 * user's time zone. Deterministic: the model never does date arithmetic.
 */

export interface ResolvedRange extends TimeRange {
  /** Local wall-clock bounds, `YYYY-MM-DD HH:mm`. */
  readonly fromLocal: string;
  readonly toLocal: string;
  readonly timeZone: string;
}

export type RangeResult =
  | { readonly ok: true; readonly range: ResolvedRange }
  | { readonly ok: false; readonly message: string };

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function zonedParts(ts: number, timeZone: string): Parts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(ts);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
  };
}

const asUtc = (p: Parts) => Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);

/** The instant at which the zone's clock shows `parts`. */
function zonedToUtc(parts: Parts, timeZone: string): number {
  const wanted = asUtc(parts);
  let guess = wanted;
  // Two passes settle the offset, including across a DST change.
  for (let pass = 0; pass < 2; pass += 1) {
    guess += wanted - asUtc(zonedParts(guess, timeZone));
  }
  return guess;
}

export function formatLocal(ts: number, timeZone: string): string {
  const p = zonedParts(ts, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** Local midnight `dayOffset` days from the day containing `ts`. */
function startOfDay(ts: number, timeZone: string, dayOffset = 0): number {
  const p = zonedParts(ts, timeZone);
  return zonedToUtc({ ...p, day: p.day + dayOffset, hour: 0, minute: 0 }, timeZone);
}

const UNIT_MS: Record<string, number> = {
  minute: MINUTE_MS,
  min: MINUTE_MS,
  hour: HOUR_MS,
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
};

/** [start hour, end hour] of a part of the day; night runs into the next morning. */
const DAY_PARTS: Record<string, readonly [number, number]> = {
  morning: [6, 12],
  afternoon: [12, 18],
  evening: [18, 23],
  night: [22, 30],
};

const HELP =
  'Use an expression such as "last 2 hours", "today", "yesterday afternoon", ' +
  '"yesterday 15:00-16:00", "2026-11-17 09:00-12:00", or two ISO times "2026-11-17T15:00/2026-11-17T16:00".';

/** "15", "15:30", "3pm", "3:30 pm" as minutes after midnight. */
function clock(text: string): number | null {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text.trim());
  if (match === null) {
    return null;
  }
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (match[3] === "pm" && hour < 12) {
    hour += 12;
  } else if (match[3] === "am" && hour === 12) {
    hour = 0;
  }
  return hour > 24 || minute > 59 ? null : hour * 60 + minute;
}

function isoInstant(text: string, timeZone: string): number | null {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      text.trim(),
    );
  if (match === null) {
    return null;
  }
  if (match[6] !== undefined) {
    const parsed = Date.parse(text.trim().replace(" ", "T"));
    return Number.isNaN(parsed) ? null : parsed;
  }
  return zonedToUtc(
    {
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
      hour: Number(match[4] ?? 0),
      minute: Number(match[5] ?? 0),
    },
    timeZone,
  );
}

/** Local midnight of "today", "yesterday", "N days ago" or a date. */
function dayStart(text: string, now: number, timeZone: string): number | null {
  if (text === "today" || text === "this") {
    return startOfDay(now, timeZone);
  }
  if (text === "yesterday" || text === "last") {
    return startOfDay(now, timeZone, -1);
  }
  const ago = /^(\d+) days? ago$/.exec(text);
  if (ago !== null) {
    return startOfDay(now, timeZone, -Number(ago[1]));
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? isoInstant(text, timeZone) : null;
}

function bounds(expression: string, now: number, timeZone: string): TimeRange | null {
  const text = expression.trim().toLowerCase().replace(/\s+/g, " ");

  if (text.includes("/")) {
    const [from, to] = text.split("/").map((part) => isoInstant(part.toUpperCase(), timeZone));
    return from == null || to == null ? null : { fromMs: from, toMs: to };
  }
  if (text === "now" || text === "right now") {
    return { fromMs: now - 10 * MINUTE_MS, toMs: now };
  }
  const relative = /^(?:the )?(?:last|past) (\d+ )?(minute|min|hour|day|week|month)s?$/.exec(text);
  if (relative !== null) {
    const unit = UNIT_MS[relative[2] ?? ""] ?? HOUR_MS;
    return { fromMs: now - Number(relative[1] ?? 1) * unit, toMs: now };
  }

  // "<day>", "<day> <part>", "<day> at 3pm", "<day> 15:00-16:00", "<day> from 15:00 to 16:00".
  const day = /^(today|yesterday|this|last|\d+ days? ago|\d{4}-\d{2}-\d{2})(?: (.+))?$/.exec(text);
  if (day === null) {
    return null;
  }
  const start = dayStart(day[1] ?? "", now, timeZone);
  if (start === null) {
    return null;
  }
  const rest = day[2];
  if (rest === undefined) {
    // A local day is not always 24 hours (DST), so end at the next local midnight.
    return day[1] === "this" || day[1] === "last"
      ? null
      : { fromMs: start, toMs: startOfDay(start + DAY_MS / 2, timeZone, 1) };
  }
  const part = DAY_PARTS[rest];
  if (part !== undefined) {
    return { fromMs: start + part[0] * HOUR_MS, toMs: start + part[1] * HOUR_MS };
  }
  const span = /^(?:from |between )?(.+?)\s*(?:-|–|to|and|until)\s*(.+)$/.exec(rest);
  if (span !== null) {
    const from = clock(span[1] ?? "");
    const to = clock(span[2] ?? "");
    return from === null || to === null
      ? null
      : { fromMs: start + from * MINUTE_MS, toMs: start + to * MINUTE_MS };
  }
  const at = clock(rest.replace(/^(?:at|around) /, ""));
  return at === null
    ? null
    : { fromMs: start + at * MINUTE_MS, toMs: start + at * MINUTE_MS + HOUR_MS };
}

/**
 * Resolves a time expression against `now`. The end is clamped to `now`: the
 * future has no data.
 */
export function resolveTimeRange(expression: string, now: number, timeZone: string): RangeResult {
  const found = bounds(expression, now, timeZone);
  if (found === null) {
    return { ok: false, message: `Could not understand the time range "${expression}". ${HELP}` };
  }
  const toMs = Math.min(found.toMs, now);
  if (found.fromMs >= toMs) {
    return {
      ok: false,
      message: `The range "${expression}" is empty or entirely in the future. ${HELP}`,
    };
  }
  return {
    ok: true,
    range: {
      fromMs: found.fromMs,
      toMs,
      fromLocal: formatLocal(found.fromMs, timeZone),
      toLocal: formatLocal(toMs, timeZone),
      timeZone,
    },
  };
}
