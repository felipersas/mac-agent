import { describe, expect, it } from "vitest";
import type { ChartTheme } from "./chart-theme.ts";
import { buildSeriesOption, type ChartPoint } from "./series-option.ts";

const THEME: ChartTheme = {
  palette: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"],
  text: "text",
  textMuted: "muted",
  border: "border",
  surface: "surface",
  ok: "ok",
  warn: "warn",
  crit: "crit",
  fontFamily: "Inter",
};

const START = 1_800_000_000_000;
const STEP = 60_000;

function points(count: number): ChartPoint[] {
  return Array.from({ length: count }, (_, index) => ({
    ts: START + index * STEP,
    avg: 10 + (index % 7),
    // One short spike that only the maximum shows.
    max: index === 1234 ? 300 : 12 + (index % 7),
  }));
}

interface Line {
  id: string;
  data: [number, number | null][];
  stack?: string;
  markArea?: { data: [{ xAxis: number; name: string }, { xAxis: number }][] };
}

function build(overrides: Partial<Parameters<typeof buildSeriesOption>[0]> = {}) {
  const option = buildSeriesOption({
    series: [{ id: "cpu", label: "CPU", color: 0, points: points(2000) }],
    range: { fromMs: START, toMs: START + 2000 * STEP },
    gaps: [],
    theme: THEME,
    formatValue: (value) => `${value}%`,
    ...overrides,
  }) as {
    animation: boolean;
    series: Line[];
    xAxis: { min: number; max: number };
    brush?: object;
    tooltip: { formatter: (params: unknown) => string };
  };
  const line = (id: string) => {
    const found = option.series.find((entry) => entry.id === id);
    if (found === undefined) {
      throw new Error(`no series ${id}`);
    }
    return found;
  };
  return { option, line };
}

describe("buildSeriesOption", () => {
  it("keeps all 2000 points and draws the maximum as a band over the average", () => {
    const { option, line } = build();
    expect(option.series.map((entry) => entry.id)).toEqual(["avg:cpu", "base:cpu", "max:cpu"]);
    expect(line("avg:cpu").data).toHaveLength(2000);
    // Base + band stack up to the maximum, so the spike is visible.
    expect(line("base:cpu").stack).toBe(line("max:cpu").stack);
    const base = line("base:cpu").data[1234]?.[1] ?? 0;
    const band = line("max:cpu").data[1234]?.[1] ?? 0;
    expect(base + band).toBe(300);
  });

  it("pins the time axis to the range and never animates", () => {
    const { option } = build();
    expect(option.xAxis).toMatchObject({ min: START, max: START + 2000 * STEP });
    expect(option.animation).toBe(false);
  });

  it("marks gaps as areas and breaks the line across them", () => {
    const gap = { start: START + 100 * STEP + 1, end: START + 400 * STEP, kind: "sleep" as const };
    const { line } = build({ gaps: [gap] });
    expect(line("avg:cpu").markArea?.data).toEqual([
      [{ xAxis: gap.start, name: "Asleep" }, { xAxis: gap.end }],
    ]);
    expect(line("avg:cpu").data).toContainEqual([gap.start, null]);
  });

  it("omits the band when maximum equals average", () => {
    const flat = points(10).map((point) => ({ ...point, max: point.avg }));
    const { option } = build({ series: [{ id: "raw", label: "Raw", color: 1, points: flat }] });
    expect(option.series.map((entry) => entry.id)).toEqual(["avg:raw"]);
  });

  it("enables range selection only when asked", () => {
    expect(build().option.brush).toBeUndefined();
    expect(build({ brush: true }).option.brush).toMatchObject({ brushType: "lineX" });
  });

  it("describes the hovered instant with average and maximum", () => {
    const { option } = build();
    const ts = START + 1234 * STEP;
    const html = option.tooltip.formatter([{ seriesId: "avg:cpu", axisValue: ts, data: [ts, 12] }]);
    expect(html).toContain("CPU");
    expect(html).toContain("max 300%");
  });
});
