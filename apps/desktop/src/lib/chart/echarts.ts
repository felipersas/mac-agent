/** The only module that imports ECharts: tree-shaken to what the app draws. */
import { LineChart } from "echarts/charts";
import {
  BrushComponent,
  GridComponent,
  MarkAreaComponent,
  ToolboxComponent,
  TooltipComponent,
} from "echarts/components";
import { connect, init, use } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

use([
  LineChart,
  GridComponent,
  TooltipComponent,
  MarkAreaComponent,
  BrushComponent,
  ToolboxComponent,
  CanvasRenderer,
]);

/** The slice of an ECharts instance the app relies on. */
export interface ChartInstance {
  group: string;
  setOption(option: object, settings?: object): void;
  dispatchAction(action: object): void;
  on(event: string, handler: (params: unknown) => void): void;
  resize(): void;
  dispose(): void;
}

export function createChart(element: HTMLElement): ChartInstance {
  return init(element, undefined, { renderer: "canvas" }) as unknown as ChartInstance;
}

/** Shares hover cursor and brush between every chart in `group`. */
export function connectGroup(group: string): void {
  connect(group);
}
