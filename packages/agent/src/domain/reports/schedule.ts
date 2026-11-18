import type { Report, ReportSchedule } from "@mac-agent/shared";
import type { ClockPort, LoggerPort, ReportStorePort } from "../../ports/index.ts";
import type { TimeRange } from "../metrics.ts";
import { DAY_MS, HOUR_MS } from "../resolution.ts";

const WEEK_MS = 7 * DAY_MS;

function localParts(ts: number, timeZone: string): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(ts);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
    parts.find((part) => part.type === "weekday")?.value ?? "",
  );
  return { weekday, hour: Number(parts.find((part) => part.type === "hour")?.value ?? 0) };
}

/** The first whole hour after `after` that falls on the schedule's weekday and hour. */
export function nextOccurrence(schedule: ReportSchedule, after: number, timeZone: string): number {
  let candidate = Math.floor(after / HOUR_MS) * HOUR_MS + HOUR_MS;
  for (let step = 0; step < 8 * 24; step += 1) {
    const local = localParts(candidate, timeZone);
    if (local.weekday === schedule.weekday && local.hour === schedule.hour) {
      return candidate;
    }
    candidate += HOUR_MS;
  }
  return candidate;
}

export interface ReportScheduler {
  /** Generates the weekly report when it is due. Called about once a minute. */
  tick(): Promise<Report | null>;
}

/**
 * Weekly reports. The due time is persisted, so a report missed while the app
 * was closed is produced at the next start, for the week it was meant to
 * cover. Disabled means no report and no model call.
 */
export function createReportScheduler(deps: {
  store: ReportStorePort;
  clock: ClockPort;
  logger: LoggerPort;
  generate: (range: TimeRange) => Promise<Report>;
}): ReportScheduler {
  let running = false;
  return {
    async tick() {
      const schedule = deps.store.schedule();
      if (!schedule.enabled) {
        deps.store.setNextRunAt(null);
        return null;
      }
      const now = deps.clock.now();
      const timeZone = deps.clock.timeZone();
      const due = deps.store.nextRunAt();
      if (due === null) {
        deps.store.setNextRunAt(nextOccurrence(schedule, now, timeZone));
        return null;
      }
      if (now < due || running) {
        return null;
      }
      running = true;
      try {
        // The week that ended when the report was due, not when we got to it.
        const report = await deps.generate({ fromMs: due - WEEK_MS, toMs: due });
        deps.store.save(report);
        deps.store.setNextRunAt(nextOccurrence(schedule, Math.max(now, due), timeZone));
        return report;
      } catch (error) {
        deps.logger.warn("scheduled report failed", { cause: String(error) });
        // Try again in an hour rather than on every tick.
        deps.store.setNextRunAt(now + HOUR_MS);
        return null;
      } finally {
        running = false;
      }
    },
  };
}
