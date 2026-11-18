import { useEffect, useMemo, useRef } from "react";
import { useChartTheme } from "@/lib/chart/chart-theme.ts";
import { type ChartInstance, connectGroup, createChart } from "@/lib/chart/echarts.ts";
import { buildSeriesOption, type ChartGap, type ChartSeries } from "@/lib/chart/series-option.ts";
import { MIN_RANGE_MS, type TimeRange } from "@/lib/range.ts";
import { cn } from "@/lib/utils.ts";

export interface TimeSeriesChartProps {
  readonly series: readonly ChartSeries[];
  readonly range: TimeRange;
  readonly gaps: readonly ChartGap[];
  /** Describes the chart to assistive technology. */
  readonly label: string;
  readonly formatValue: (value: number) => string;
  readonly yMax?: number;
  readonly step?: boolean;
  /** Charts in the same group share the hover cursor. */
  readonly group?: string;
  /** Called when the user drags across a span; enables drag-to-zoom. */
  readonly onBrush?: (range: TimeRange) => void;
  readonly className?: string;
}

interface BrushEnd {
  areas?: { coordRange?: [number, number] }[];
}

const SELECT_CURSOR = {
  type: "takeGlobalCursor",
  key: "brush",
  brushOption: { brushType: "lineX", brushMode: "single" },
};

/**
 * Average line, maximum band and gap areas over time. Updates merge into the
 * existing canvas instead of remounting it.
 */
export function TimeSeriesChart(props: TimeSeriesChartProps) {
  const { series, range, gaps, formatValue, yMax, step, group, onBrush } = props;
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartInstance | null>(null);
  const brushHandler = useRef(onBrush);
  brushHandler.current = onBrush;
  const theme = useChartTheme();
  const canBrush = onBrush !== undefined;

  const option = useMemo(
    () =>
      buildSeriesOption({
        series,
        range,
        gaps,
        theme,
        formatValue,
        brush: canBrush,
        ...(yMax === undefined ? {} : { yMax }),
        ...(step === undefined ? {} : { step }),
      }),
    [series, range, gaps, theme, formatValue, yMax, step, canBrush],
  );

  useEffect(() => {
    const element = container.current;
    if (element === null) {
      return;
    }
    const instance = createChart(element);
    chart.current = instance;
    instance.on("brushEnd", (params) => {
      const selected = (params as BrushEnd).areas?.[0]?.coordRange;
      instance.dispatchAction({ type: "brush", areas: [] });
      if (selected === undefined) {
        return;
      }
      const [fromMs, toMs] = [Math.round(selected[0]), Math.round(selected[1])];
      if (toMs - fromMs >= MIN_RANGE_MS) {
        brushHandler.current?.({ fromMs, toMs });
      }
    });
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = chart.current;
    if (instance === null || group === undefined) {
      return;
    }
    instance.group = group;
    connectGroup(group);
  }, [group]);

  useEffect(() => {
    const instance = chart.current;
    if (instance === null) {
      return;
    }
    instance.setOption(option, { replaceMerge: ["series"] });
    if (canBrush) {
      // Dragging selects a range without the user picking a tool first.
      instance.dispatchAction(SELECT_CURSOR);
    }
  }, [option, canBrush]);

  return (
    <div
      ref={container}
      role="img"
      aria-label={props.label}
      className={cn("h-32 w-full", canBrush && "cursor-crosshair", props.className)}
    />
  );
}
