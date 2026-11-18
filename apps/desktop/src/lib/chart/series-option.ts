import { formatAxisTime, formatDateTime } from "../format.ts";
import type { TimeRange } from "../range.ts";
import type { ChartTheme } from "./chart-theme.ts";

export interface ChartPoint {
  readonly ts: number;
  readonly avg: number;
  readonly max: number;
}

export interface ChartGap {
  readonly start: number;
  readonly end: number;
  readonly kind: "sleep" | "paused" | "stopped";
}

export interface ChartSeries {
  readonly id: string;
  readonly label: string;
  /** Index into the 8-color palette. */
  readonly color: number;
  readonly points: readonly ChartPoint[];
}

export interface SeriesOptionInput {
  readonly series: readonly ChartSeries[];
  readonly range: TimeRange;
  readonly gaps: readonly ChartGap[];
  readonly theme: ChartTheme;
  readonly formatValue: (value: number) => string;
  /** Fixed top of the value axis (100 for percentages); otherwise fits the data. */
  readonly yMax?: number;
  /** Draw horizontal steps, for discrete states such as thermal level. */
  readonly step?: boolean;
  /** Whether dragging selects a range. */
  readonly brush?: boolean;
}

const GAP_LABELS: Record<ChartGap["kind"], string> = {
  sleep: "Asleep",
  paused: "Paused",
  stopped: "Not running",
};

type Datum = [number, number | null];

/** Line data with a null at each gap start, so the line breaks instead of bridging it. */
function withBreaks(
  points: readonly ChartPoint[],
  gaps: readonly ChartGap[],
  value: (p: ChartPoint) => number,
): Datum[] {
  const data: Datum[] = points.map((point) => [point.ts, value(point)]);
  for (const gap of gaps) {
    data.push([gap.start, null]);
  }
  return data.sort((a, b) => a[0] - b[0]);
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * The ECharts option for one time-series chart: the average as a line, the
 * maximum as a translucent band above it, and sleep/pause/downtime as shaded
 * areas. Pure, so it is tested without a canvas. The data arrives already
 * downsampled by the Rust query layer; nothing is decimated here.
 */
export function buildSeriesOption(input: SeriesOptionInput): object {
  const { series, range, gaps, theme, formatValue } = input;
  const span = range.toMs - range.fromMs;
  const color = (index: number) => theme.palette[index % theme.palette.length] ?? theme.text;

  const lines = series.flatMap((entry, index) => {
    const tone = color(entry.color);
    const shared = {
      type: "line",
      showSymbol: false,
      connectNulls: false,
      ...(input.step === true ? { step: "end" } : {}),
    };
    const hasBand = entry.points.some((point) => point.max > point.avg);
    const average = {
      ...shared,
      id: `avg:${entry.id}`,
      name: entry.label,
      data: withBreaks(entry.points, gaps, (point) => point.avg),
      lineStyle: { width: 1.5, color: tone },
      itemStyle: { color: tone },
      z: 3,
      ...(index === 0 && gaps.length > 0
        ? {
            markArea: {
              silent: true,
              itemStyle: { color: theme.textMuted, opacity: 0.14 },
              label: { color: theme.textMuted, fontSize: 10, position: "insideTop" },
              data: gaps.map((gap) => [
                { xAxis: gap.start, name: GAP_LABELS[gap.kind] },
                { xAxis: gap.end },
              ]),
            },
          }
        : {}),
    };
    if (!hasBand) {
      return [average];
    }
    // The band is two stacked series: an invisible base at the average and
    // the distance up to the maximum, filled.
    const stack = `band:${entry.id}`;
    const hidden = { lineStyle: { opacity: 0 }, silent: true, tooltip: { show: false }, z: 2 };
    return [
      average,
      {
        ...shared,
        ...hidden,
        id: `base:${entry.id}`,
        stack,
        data: withBreaks(entry.points, gaps, (point) => point.avg),
      },
      {
        ...shared,
        ...hidden,
        id: `max:${entry.id}`,
        stack,
        data: withBreaks(entry.points, gaps, (point) => point.max - point.avg),
        areaStyle: { color: tone, opacity: 0.22 },
      },
    ];
  });

  const tooltip = (params: unknown): string => {
    const items = (Array.isArray(params) ? params : [params]) as {
      seriesId?: string;
      axisValue?: number;
      data?: Datum;
    }[];
    const ts = items[0]?.axisValue ?? items[0]?.data?.[0];
    if (ts === undefined) {
      return "";
    }
    const rows = series.flatMap((entry) => {
      const hit = items.find((item) => item.seriesId === `avg:${entry.id}`)?.data?.[0];
      const point = entry.points.find((candidate) => candidate.ts === hit);
      if (point === undefined) {
        return [];
      }
      const peak =
        point.max > point.avg
          ? ` <span style="color:${theme.textMuted}">max ${formatValue(point.max)}</span>`
          : "";
      return [
        `<div><span style="color:${color(entry.color)}">●</span> ${escapeHtml(entry.label)} <b>${formatValue(point.avg)}</b>${peak}</div>`,
      ];
    });
    return `<div style="color:${theme.textMuted}">${formatDateTime(ts)}</div>${rows.join("")}`;
  };

  return {
    // No animation: six synchronized charts stay smooth, and it honors reduced motion.
    animation: false,
    textStyle: { fontFamily: theme.fontFamily, color: theme.text },
    grid: { left: 8, right: 12, top: 10, bottom: 4, containLabel: true },
    xAxis: {
      type: "time",
      min: range.fromMs,
      max: range.toMs,
      axisLine: { lineStyle: { color: theme.border } },
      axisTick: { show: false },
      axisLabel: {
        color: theme.textMuted,
        fontSize: 10,
        hideOverlap: true,
        formatter: (value: number) => formatAxisTime(value, span),
      },
      splitLine: { show: false },
      axisPointer: { lineStyle: { color: theme.textMuted } },
    },
    yAxis: {
      type: "value",
      min: 0,
      ...(input.yMax === undefined ? {} : { max: input.yMax }),
      splitNumber: 3,
      axisLabel: { color: theme.textMuted, fontSize: 10, formatter: formatValue },
      splitLine: { lineStyle: { color: theme.border, opacity: 0.6 } },
    },
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      padding: [6, 8],
      textStyle: { color: theme.text, fontSize: 12 },
      formatter: tooltip,
    },
    toolbox: { show: false },
    ...(input.brush === true
      ? {
          brush: {
            xAxisIndex: 0,
            brushType: "lineX",
            brushMode: "single",
            transformable: false,
            brushStyle: { color: theme.text, opacity: 0.12, borderWidth: 0 },
            throttleType: "debounce",
          },
        }
      : {}),
    series: lines,
  };
}
