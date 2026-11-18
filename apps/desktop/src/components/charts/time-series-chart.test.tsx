import { act, render } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TimeRange } from "@/lib/range.ts";

interface FakeChart {
  group: string;
  options: { xAxis: { min: number; max: number } }[];
  actions: { type: string }[];
  handlers: Record<string, (params: unknown) => void>;
  disposed: boolean;
}

const state = vi.hoisted(() => ({
  charts: [] as FakeChart[],
  connected: [] as string[],
}));

vi.mock("@/lib/chart/echarts.ts", () => ({
  createChart: () => {
    const chart: FakeChart = {
      group: "",
      options: [],
      actions: [],
      handlers: {},
      disposed: false,
    };
    state.charts.push(chart);
    return {
      get group() {
        return chart.group;
      },
      set group(value: string) {
        chart.group = value;
      },
      setOption: (option: FakeChart["options"][number]) => chart.options.push(option),
      dispatchAction: (action: { type: string }) => chart.actions.push(action),
      on: (event: string, handler: (params: unknown) => void) => {
        chart.handlers[event] = handler;
      },
      resize: () => {},
      dispose: () => {
        chart.disposed = true;
      },
    };
  },
  connectGroup: (group: string) => state.connected.push(group),
}));

const { TimeSeriesChart } = await import("./time-series-chart.tsx");

const START = 1_800_000_000_000;
const DAY: TimeRange = { fromMs: START, toMs: START + 86_400_000 };
const POINTS = [{ ts: START + 1000, avg: 5, max: 9 }];
const format = (value: number) => String(value);

function Stack() {
  const [range, setRange] = useState(DAY);
  return (
    <>
      {["CPU", "Memory"].map((label) => (
        <TimeSeriesChart
          key={label}
          label={label}
          series={[{ id: label, label, color: 0, points: POINTS }]}
          range={range}
          gaps={[]}
          group="history"
          formatValue={format}
          onBrush={setRange}
        />
      ))}
    </>
  );
}

function last<T>(items: T[]): T {
  const item = items.at(-1);
  if (item === undefined) {
    throw new Error("empty");
  }
  return item;
}

describe("TimeSeriesChart", () => {
  beforeEach(() => {
    state.charts.length = 0;
    state.connected.length = 0;
  });

  it("joins charts of a group so the hover cursor is shared", () => {
    render(<Stack />);
    expect(state.charts.map((chart) => chart.group)).toEqual(["history", "history"]);
    expect(state.connected).toContain("history");
  });

  it("a drag on one chart moves every chart to the selected range", () => {
    render(<Stack />);
    const [cpu, memory] = state.charts;
    if (cpu === undefined || memory === undefined) {
      throw new Error("charts not created");
    }
    const from = START + 3_600_000;
    const to = from + 20 * 60_000;
    act(() => cpu.handlers.brushEnd?.({ areas: [{ coordRange: [from, to] }] }));
    for (const chart of [cpu, memory]) {
      expect(last(chart.options).xAxis).toMatchObject({ min: from, max: to });
    }
    // The selection rectangle is cleared once it has been applied.
    expect(cpu.actions).toContainEqual({ type: "brush", areas: [] });
  });

  it("ignores a click or a selection too short to chart", () => {
    render(<Stack />);
    const cpu = state.charts[0];
    act(() => cpu?.handlers.brushEnd?.({ areas: [{ coordRange: [START, START + 500] }] }));
    act(() => cpu?.handlers.brushEnd?.({ areas: [] }));
    expect(last(cpu?.options ?? []).xAxis).toMatchObject({ min: DAY.fromMs, max: DAY.toMs });
  });

  it("updates in place and disposes the canvas on unmount", () => {
    const { unmount } = render(<Stack />);
    expect(state.charts).toHaveLength(2);
    unmount();
    expect(state.charts.every((chart) => chart.disposed)).toBe(true);
  });
});
