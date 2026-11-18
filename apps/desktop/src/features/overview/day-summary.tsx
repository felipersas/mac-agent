import { useMemo } from "react";
import { TimeSeriesChart } from "@/components/charts/time-series-chart.tsx";
import { Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/state.tsx";
import type { ChartSeries } from "@/lib/chart/series-option.ts";
import { formatPercent } from "@/lib/format.ts";
import { errorMessage } from "@/lib/ipc.ts";
import type { TimeRange } from "@/lib/range.ts";
import { useDaySeries, useLiveSnapshot } from "./queries.ts";

const formatValue = (value: number) => formatPercent(value);

/** System CPU and memory (as % of installed memory) for the last 24 hours. */
export function DaySummary(props: { range: TimeRange }) {
  const cpu = useDaySeries("cpuPct", props.range);
  const memory = useDaySeries("memUsed", props.range);
  const memTotal = useLiveSnapshot().data?.memTotal ?? null;

  const series = useMemo<ChartSeries[]>(() => {
    const result: ChartSeries[] = [];
    if (cpu.data !== undefined) {
      result.push({ id: "cpu", label: "CPU", color: 0, points: cpu.data.points });
    }
    if (memory.data !== undefined && memTotal !== null && memTotal > 0) {
      const toPercent = (bytes: number) => (bytes / memTotal) * 100;
      result.push({
        id: "memory",
        label: "Memory",
        color: 1,
        points: memory.data.points.map((point) => ({
          ts: point.ts,
          avg: toPercent(point.avg),
          max: toPercent(point.max),
        })),
      });
    }
    return result;
  }, [cpu.data, memory.data, memTotal]);

  const gaps = cpu.data?.gaps ?? memory.data?.gaps ?? [];
  const error = cpu.error ?? memory.error;
  let body: React.ReactNode;
  if (cpu.isPending || memory.isPending) {
    body = <LoadingState label="Loading the 24-hour summary" />;
  } else if (error !== null) {
    body = (
      <ErrorState title="Could not load the 24-hour summary">{errorMessage(error)}</ErrorState>
    );
  } else if (series.every((entry) => entry.points.length === 0) && gaps.length === 0) {
    body = (
      <EmptyState title="No history yet">
        The chart fills in as samples are recorded over the next minutes.
      </EmptyState>
    );
  } else {
    body = (
      <div className="flex flex-col gap-1 p-3">
        <TimeSeriesChart
          label="System CPU and memory as a percentage, last 24 hours"
          series={series}
          range={props.range}
          gaps={gaps}
          yMax={100}
          formatValue={formatValue}
          className="h-40"
        />
        <ul className="m-0 flex list-none gap-4 p-0 text-text-muted text-xs">
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-3 bg-chart-1" />
            CPU
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-3 bg-chart-2" />
            Memory, % of installed
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 bg-surface-3" />
            Asleep, paused or not running
          </li>
        </ul>
      </div>
    );
  }
  return <Panel title="Last 24 hours">{body}</Panel>;
}
