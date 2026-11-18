import { chartMetricSchema } from "@mac-agent/shared";
import { z } from "zod";
import type { ProcessMetric, SeriesTarget, SystemMetric, TimeRange } from "../domain/metrics.ts";
import { DAY_MS, pickResolution } from "../domain/resolution.ts";
import { formatLocal } from "../domain/time-range.ts";
import { matchApplication } from "./applications.ts";
import {
  describeGaps,
  explainNoData,
  PROCESS_UNITS,
  summarizeSeries,
  UNITS,
  type Unit,
} from "./summarize.ts";
import {
  type AgentTool,
  defineTool,
  describeRange,
  fail,
  rangeInput,
  resolveRange,
  type ToolContext,
  type ToolOutcome,
} from "./tool.ts";

const processMetric = z
  .enum(["cpu", "memory", "energy"])
  .describe("cpu (percent of one core), memory (resident bytes) or energy (impact score)");

const RESOLUTION_LABELS = {
  raw: "individual samples",
  minute: "1-minute summaries",
  hour: "1-hour summaries",
} as const;

const SYSTEM_METRICS = {
  cpu: { metric: "cpuPct", unit: UNITS.systemCpu },
  memory: { metric: "memUsed", unit: UNITS.memory },
  memoryPressure: { metric: "memPressure", unit: UNITS.level },
  swap: { metric: "swapUsed", unit: UNITS.memory },
  load: { metric: "load1", unit: UNITS.load },
  diskFree: { metric: "diskFree", unit: UNITS.gb },
  battery: { metric: "batteryPct", unit: UNITS.percent },
  thermal: { metric: "thermalState", unit: UNITS.level },
} satisfies Record<string, { metric: SystemMetric; unit: Unit }>;

const LEVEL_NOTE =
  "memoryPressure: 0 normal, 1 warning, 2 critical. thermal: 0 nominal, 1 fair, 2 serious, 3 critical.";

function notFound(context: ToolContext, application: string): ToolOutcome {
  const { close } = matchApplication(context.metrics, application);
  return fail(
    "not_found",
    `No application named "${application}" appears in the recorded history.` +
      (close.length > 0 ? " Did you mean one of the suggestions?" : ""),
    close,
  );
}

/** Summary of one series, or the structured reason there is nothing to summarize. */
function history(target: SeriesTarget, range: TimeRange, unit: Unit, context: ToolContext) {
  const timeZone = context.clock.timeZone();
  const series = context.metrics.series(target, range);
  if (series.points.length === 0) {
    return {
      ok: false as const,
      outcome: fail(
        "no_data",
        explainNoData(range, series.gaps, context.metrics.dataRange(), timeZone),
      ),
    };
  }
  return { ok: true as const, summary: summarizeSeries(series, timeZone, unit), series };
}

const resolveTimeRangeTool = defineTool({
  name: "resolve_time_range",
  description:
    "Turn a time expression into exact local start and end times. Use it when the user's " +
    "wording is vague and you want to state the exact period; other tools resolve ranges themselves.",
  input: z.object({ range: rangeInput }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    return resolved.ok
      ? { ok: true, data: { range: describeRange(resolved.range) } }
      : resolved.outcome;
  },
});

const findApplicationTool = defineTool({
  name: "find_application",
  description:
    "Look up the recorded name of an application from an approximate name. Use it before " +
    "asking for an application's history when unsure of the exact name.",
  input: z.object({ query: z.string().min(1).describe("Approximate application name") }),
  run(input, context) {
    const match = matchApplication(context.metrics, input.query);
    if (match.exact === null) {
      return notFound(context, input.query);
    }
    return { ok: true, data: { application: match.exact, similar: match.close } };
  },
});

const topConsumersTool = defineTool({
  name: "top_consumers",
  description:
    "Rank the applications (or individual processes) that used the most CPU, memory or energy " +
    "over a time range, with average, maximum and share of the total. Start here for " +
    '"what was heavy" questions.',
  input: z.object({
    range: rangeInput,
    metric: processMetric,
    groupBy: z.enum(["application", "process"]).default("application"),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const { range } = resolved;
    const entries = context.metrics.topConsumers({ ...input, range });
    if (entries.length === 0) {
      const { gaps } = context.metrics.series({ kind: "system", metric: "cpuPct" }, range);
      return fail(
        "no_data",
        explainNoData(range, gaps, context.metrics.dataRange(), context.clock.timeZone()),
      );
    }
    const unit = PROCESS_UNITS[input.metric];
    return {
      ok: true,
      data: {
        range: describeRange(range),
        resolution: RESOLUTION_LABELS[pickResolution(range, context.clock.now())],
        metric: input.metric,
        unit: unit.label,
        entries: entries.map((entry) => ({
          name: entry.name,
          average: unit.scale(entry.avg),
          ...(entry.max === null ? {} : { maximum: unit.scale(entry.max) }),
          sharePercent: Math.round(entry.share * 1000) / 10,
        })),
      },
    };
  },
});

const LIVE_MAX_AGE_MS = 10_000;

const liveStateTool = defineTool({
  name: "live_state",
  description:
    "Current state of the Mac (CPU, memory, pressure, disk, battery, thermal) and what is " +
    'using the most CPU and memory right now. Use it for "right now" questions.',
  input: z.object({}),
  run(_input, context) {
    const now = context.clock.now();
    const snapshot = context.metrics.latestSystem();
    if (snapshot === null || now - snapshot.ts > LIVE_MAX_AGE_MS) {
      return fail(
        "no_data",
        snapshot === null
          ? "No data has been recorded yet."
          : `The newest sample is ${Math.round((now - snapshot.ts) / 1000)} seconds old: collection is paused or not running, so the current state is unknown.`,
      );
    }
    const range = { fromMs: now - 15_000, toMs: now + 1 };
    const top = (metric: ProcessMetric) =>
      context.metrics
        .topConsumers({ metric, groupBy: "application", range, limit: 5 })
        .map((entry) => ({ name: entry.name, value: PROCESS_UNITS[metric].scale(entry.avg) }));
    const scaled = (value: number | null, unit: Unit) =>
      value === null ? null : unit.scale(value);
    return {
      ok: true,
      data: {
        sampledAt: formatLocal(snapshot.ts, context.clock.timeZone()),
        ageSeconds: Math.round((now - snapshot.ts) / 1000),
        cpuPercent: scaled(snapshot.cpuPct, UNITS.systemCpu),
        memoryUsedMb: scaled(snapshot.memUsed, UNITS.memory),
        memoryPressure: snapshot.memPressure,
        swapUsedMb: scaled(snapshot.swapUsed, UNITS.memory),
        diskFreeGb: scaled(snapshot.diskFree, UNITS.gb),
        batteryPercent: snapshot.batteryPct,
        onAcPower: snapshot.onAc,
        thermalState: snapshot.thermalState,
        levels: LEVEL_NOTE,
        topCpu: top("cpu"),
        topMemory: top("memory"),
      },
    };
  },
});

const processHistoryTool = defineTool({
  name: "process_history",
  description:
    "History of one application over a time range: average, minimum, maximum, notable peaks " +
    "with start time and duration, and periods without data.",
  input: z.object({
    application: z.string().min(1).describe("Application name as recorded"),
    metric: processMetric,
    range: rangeInput,
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const { exact } = matchApplication(context.metrics, input.application);
    if (exact === null) {
      return notFound(context, input.application);
    }
    const result = history(
      { kind: "app", application: exact, metric: input.metric },
      resolved.range,
      PROCESS_UNITS[input.metric],
      context,
    );
    if (!result.ok) {
      return result.outcome;
    }
    return {
      ok: true,
      data: {
        application: exact,
        metric: input.metric,
        range: describeRange(resolved.range),
        ...result.summary,
      },
    };
  },
});

const systemHistoryTool = defineTool({
  name: "system_history",
  description:
    "History of a whole-machine metric over a time range, with notable peaks and periods " +
    `without data. ${LEVEL_NOTE}`,
  input: z.object({
    metric: z.enum(["cpu", "memory", "memoryPressure", "swap", "load", "diskFree"]),
    range: rangeInput,
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const { metric, unit } = SYSTEM_METRICS[input.metric];
    const result = history({ kind: "system", metric }, resolved.range, unit, context);
    if (!result.ok) {
      return result.outcome;
    }
    return {
      ok: true,
      data: { metric: input.metric, range: describeRange(resolved.range), ...result.summary },
    };
  },
});

const compareWindowsTool = defineTool({
  name: "compare_windows",
  description:
    "Compare two time ranges: which applications changed the most for a metric, and how " +
    'system CPU, memory and memory pressure differ. Use it for "what changed" questions, ' +
    "for example the hour before a slowdown against the hour of the slowdown.",
  input: z.object({
    baseline: rangeInput.describe("The reference period (see range formats in other tools)"),
    compared: rangeInput.describe("The period to compare against the baseline"),
    metric: processMetric,
  }),
  run(input, context) {
    const baseline = resolveRange(input.baseline, context);
    if (!baseline.ok) {
      return baseline.outcome;
    }
    const compared = resolveRange(input.compared, context);
    if (!compared.ok) {
      return compared.outcome;
    }
    const unit = PROCESS_UNITS[input.metric];
    const averages = (range: TimeRange) =>
      new Map(
        context.metrics
          .topConsumers({ metric: input.metric, groupBy: "application", range, limit: 200 })
          .map((entry) => [entry.name, entry.avg]),
      );
    const [before, after] = [averages(baseline.range), averages(compared.range)];
    if (before.size === 0 || after.size === 0) {
      const empty = before.size === 0 ? baseline.range : compared.range;
      const { gaps } = context.metrics.series({ kind: "system", metric: "cpuPct" }, empty);
      return fail(
        "no_data",
        `${before.size === 0 ? "The baseline" : "The compared range"} has no data. ` +
          explainNoData(empty, gaps, context.metrics.dataRange(), context.clock.timeZone()),
      );
    }
    const changes = [...new Set([...before.keys(), ...after.keys()])]
      .map((name) => {
        const [from, to] = [before.get(name) ?? 0, after.get(name) ?? 0];
        return {
          name,
          baseline: unit.scale(from),
          compared: unit.scale(to),
          change: unit.scale(to - from),
        };
      })
      .filter((entry) => entry.change !== 0)
      .sort((a, b) => b.change - a.change);

    const system = Object.fromEntries(
      (["cpu", "memory", "memoryPressure"] as const).map((name) => {
        const { metric, unit: systemUnit } = SYSTEM_METRICS[name];
        const average = (range: TimeRange) => {
          const { points } = context.metrics.series({ kind: "system", metric }, range);
          return points.length === 0
            ? null
            : systemUnit.scale(points.reduce((sum, point) => sum + point.avg, 0) / points.length);
        };
        return [
          name,
          {
            unit: systemUnit.label,
            baseline: average(baseline.range),
            compared: average(compared.range),
          },
        ];
      }),
    );
    return {
      ok: true,
      data: {
        metric: input.metric,
        unit: unit.label,
        baseline: describeRange(baseline.range),
        compared: describeRange(compared.range),
        largestIncreases: changes.filter((entry) => entry.change > 0).slice(0, 5),
        largestDecreases: changes
          .filter((entry) => entry.change < 0)
          .reverse()
          .slice(0, 3),
        system,
      },
    };
  },
});

const loginItemsTool = defineTool({
  name: "login_items",
  description:
    "Login items and launch agents (things that start automatically), with the date each was " +
    "first seen. Set newWithinDays to list only the ones that first appeared recently.",
  input: z.object({
    newWithinDays: z
      .number()
      .int()
      .min(1)
      .max(365)
      .optional()
      .describe("Only items first seen in the last N days"),
  }),
  run(input, context) {
    const timeZone = context.clock.timeZone();
    const all = context.metrics.loginItems();
    const since =
      input.newWithinDays === undefined ? null : context.clock.now() - input.newWithinDays * DAY_MS;
    const items =
      since === null ? all : all.filter((item) => item.isNew && item.firstSeen >= since);
    return {
      ok: true,
      data: {
        total: all.length,
        ...(since === null ? {} : { firstSeenSince: formatLocal(since, timeZone) }),
        items: items.map((item) => ({
          label: item.label,
          path: item.path,
          kind: item.kind,
          enabled: item.enabled,
          firstSeen: formatLocal(item.firstSeen, timeZone),
        })),
      },
    };
  },
});

const diskUsageTool = defineTool({
  name: "disk_usage",
  description:
    "Size of the largest folders under the home directory from the latest daily snapshot, with " +
    "the change since the previous snapshot. Folders marked noAccess could not be measured.",
  input: z.object({ limit: z.number().int().min(1).max(20).default(10) }),
  run(input, context) {
    const timeZone = context.clock.timeZone();
    const usage = context.metrics.diskUsage();
    if (usage.ts === null) {
      return fail(
        "no_data",
        "No disk usage snapshot has been taken yet; the first one runs within a day.",
      );
    }
    return {
      ok: true,
      data: {
        snapshotAt: formatLocal(usage.ts, timeZone),
        previousSnapshotAt:
          usage.previousTs === null ? null : formatLocal(usage.previousTs, timeZone),
        unit: "GB",
        folders: usage.entries.slice(0, input.limit).map((entry) =>
          entry.bytes === null
            ? { path: entry.path, noAccess: true }
            : {
                path: entry.path,
                size: UNITS.gb.scale(entry.bytes),
                change:
                  entry.previousBytes === null
                    ? null
                    : UNITS.gb.scale(entry.bytes - entry.previousBytes),
              },
        ),
      },
    };
  },
});

const batteryThermalTool = defineTool({
  name: "battery_thermal_history",
  description: `Battery charge and thermal state over a time range. ${LEVEL_NOTE}`,
  input: z.object({ range: rangeInput }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    const timeZone = context.clock.timeZone();
    const { range } = resolved;
    const thermal = context.metrics.series({ kind: "system", metric: "thermalState" }, range);
    const battery = context.metrics.series({ kind: "system", metric: "batteryPct" }, range);
    if (thermal.points.length === 0 && battery.points.length === 0) {
      return fail(
        "no_data",
        explainNoData(range, thermal.gaps, context.metrics.dataRange(), timeZone),
      );
    }
    const power = context.metrics.series({ kind: "system", metric: "onAc" }, range).points;
    const hot = thermal.points.filter((point) => point.max >= 1);
    return {
      ok: true,
      data: {
        range: describeRange(range),
        battery:
          battery.points.length === 0
            ? "This Mac has no battery, or none was recorded."
            : {
                startPercent: UNITS.percent.scale(battery.points[0]?.avg ?? 0),
                endPercent: UNITS.percent.scale(battery.points.at(-1)?.avg ?? 0),
                lowestPercent: UNITS.percent.scale(Math.min(...battery.points.map((p) => p.avg))),
                shareOfTimeOnAcPercent:
                  power.length === 0
                    ? null
                    : UNITS.percent.scale(
                        (100 * power.reduce((s, p) => s + p.avg, 0)) / power.length,
                      ),
              },
        thermal:
          thermal.points.length === 0
            ? "No thermal data was recorded."
            : {
                highestLevel: Math.max(...thermal.points.map((point) => point.max)),
                shareOfTimeAboveNominalPercent: UNITS.percent.scale(
                  (100 * hot.length) / thermal.points.length,
                ),
                firstAboveNominal: hot[0] === undefined ? null : formatLocal(hot[0].ts, timeZone),
              },
        gaps: describeGaps(thermal.gaps, timeZone),
      },
    };
  },
});

const makeChartTool = defineTool({
  name: "make_chart",
  description:
    "Show the user an interactive chart of recorded data below your answer. You declare what " +
    "to plot; the app draws it from the recorded history, so never describe values you did " +
    "not get from another tool. Omit application for a whole-machine chart.",
  input: z.object({
    title: z.string().min(1).max(120),
    metric: chartMetricSchema.describe(
      "cpu, memory and energy work for an application or the whole machine; the others are whole-machine only",
    ),
    application: z.string().min(1).optional().describe("Application name as recorded"),
    range: rangeInput,
  }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    let application: string | null = null;
    if (input.application !== undefined) {
      if (!["cpu", "memory", "energy"].includes(input.metric)) {
        return fail(
          "invalid_input",
          `${input.metric} is a whole-machine metric; omit application.`,
        );
      }
      application = matchApplication(context.metrics, input.application).exact;
      if (application === null) {
        return notFound(context, input.application);
      }
    }
    const chart = {
      id: context.nextChartId(),
      title: input.title,
      metric: input.metric,
      application,
      fromMs: resolved.range.fromMs,
      toMs: resolved.range.toMs,
    };
    return {
      ok: true,
      chart,
      data: {
        chartId: chart.id,
        range: describeRange(resolved.range),
        note: "The chart will be displayed to the user below your answer.",
      },
    };
  },
});

const listAnomaliesTool = defineTool({
  name: "list_anomalies",
  description:
    "Problems the app detected on its own (sustained CPU, growing memory, memory pressure, " +
    "disk dropping, battery drain, heat, new heavy apps, new login items) that were active in a " +
    "time range, with when each started and ended. A good first call for open-ended questions.",
  input: z.object({ range: rangeInput }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    if (context.anomalies === undefined) {
      return fail("no_data", "Anomaly detection is not running, so there is no list to consult.");
    }
    const timeZone = context.clock.timeZone();
    const { fromMs, toMs } = resolved.range;
    const anomalies = context.anomalies
      .list({ since: fromMs, includeDismissed: true })
      .filter((anomaly) => anomaly.startedAt < toMs);
    return {
      ok: true,
      data: {
        range: describeRange(resolved.range),
        count: anomalies.length,
        anomalies: anomalies.map((anomaly) => ({
          kind: anomaly.kind,
          subject: anomaly.subject,
          severity: anomaly.severity,
          summary: anomaly.summary,
          started: formatLocal(anomaly.startedAt, timeZone),
          ended: anomaly.endedAt === null ? "still active" : formatLocal(anomaly.endedAt, timeZone),
        })),
      },
    };
  },
});

/** Every read-only inspection tool the chat agent can call. */
export const INSPECTION_TOOLS: readonly AgentTool[] = [
  resolveTimeRangeTool,
  findApplicationTool,
  topConsumersTool,
  liveStateTool,
  processHistoryTool,
  systemHistoryTool,
  compareWindowsTool,
  loginItemsTool,
  diskUsageTool,
  batteryThermalTool,
  makeChartTool,
  listAnomaliesTool,
] as AgentTool[];
