/** A canvas-free stand-in for `@/lib/chart/echarts.ts` that records what charts are told. */
import { vi } from "vitest";

export interface FakeChart {
  group: string;
  options: object[];
  actions: { type: string }[];
  handlers: Record<string, (params: unknown) => void>;
  disposed: boolean;
}

export const charts: FakeChart[] = [];

export const echartsMock = {
  createChart: () => {
    const chart: FakeChart = { group: "", options: [], actions: [], handlers: {}, disposed: false };
    charts.push(chart);
    return {
      get group() {
        return chart.group;
      },
      set group(value: string) {
        chart.group = value;
      },
      setOption: (option: object) => chart.options.push(option),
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
  connectGroup: vi.fn(),
};

export function lastOption(chart: FakeChart): { xAxis: { min: number; max: number } } {
  const option = chart.options.at(-1);
  if (option === undefined) {
    throw new Error("chart has no option yet");
  }
  return option as { xAxis: { min: number; max: number } };
}

export function resetCharts(): void {
  charts.length = 0;
}
