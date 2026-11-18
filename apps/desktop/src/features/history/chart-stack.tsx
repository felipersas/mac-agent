import { type ReactNode, useMemo } from "react";
import { TimeSeriesChart } from "@/components/charts/time-series-chart.tsx";
import { Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/state.tsx";
import type { ChartSeries } from "@/lib/chart/series-option.ts";
import { formatBytes, formatPercent, formatScore } from "@/lib/format.ts";
import { errorMessage, type ProcessMetric, type SeriesTarget } from "@/lib/ipc.ts";
import { PRESSURE_LABELS, THERMAL_LABELS } from "@/lib/metrics.ts";
import type { TimeRange } from "@/lib/range.ts";
import { useSeries } from "./queries.ts";

interface ChartSpec {
  readonly id: string;
  readonly title: string;
  readonly target: SeriesTarget;
  /** When set, isolating an application adds that application's series. */
  readonly appMetric?: ProcessMetric;
  readonly yMax?: number;
  readonly step?: boolean;
  readonly formatValue: (value: number) => string;
}

const level = (labels: readonly string[]) => (value: number) =>
  labels[Math.round(value)] ?? formatScore(value);

const CPU: ChartSpec = {
  id: "cpu",
  title: "CPU",
  target: { kind: "system", metric: "cpuPct" },
  appMetric: "cpu",
  yMax: 100,
  formatValue: formatPercent,
};

const CHARTS: readonly ChartSpec[] = [
  CPU,
  {
    id: "memory",
    title: "Memory used",
    target: { kind: "system", metric: "memUsed" },
    appMetric: "memory",
    formatValue: formatBytes,
  },
  {
    id: "pressure",
    title: "Memory pressure",
    target: { kind: "system", metric: "memPressure" },
    step: true,
    yMax: PRESSURE_LABELS.length - 1,
    formatValue: level(PRESSURE_LABELS),
  },
  {
    id: "energy",
    title: "Energy impact",
    target: { kind: "allProcesses", metric: "energy" },
    appMetric: "energy",
    formatValue: formatScore,
  },
  {
    id: "thermal",
    title: "Thermal state",
    target: { kind: "system", metric: "thermalState" },
    step: true,
    yMax: THERMAL_LABELS.length - 1,
    formatValue: level(THERMAL_LABELS),
  },
  {
    id: "battery",
    title: "Battery",
    target: { kind: "system", metric: "batteryPct" },
    yMax: 100,
    formatValue: formatPercent,
  },
];

interface ChartProps {
  readonly range: TimeRange;
  readonly app: string | undefined;
  readonly onBrush: (range: TimeRange) => void;
}

function HistoryChart({ spec, range, app, onBrush }: ChartProps & { spec: ChartSpec }) {
  const isolated = app !== undefined && spec.appMetric !== undefined ? app : undefined;
  const appTarget = useMemo<SeriesTarget | undefined>(
    () =>
      isolated !== undefined && spec.appMetric !== undefined
        ? { kind: "app", appGroup: isolated, metric: spec.appMetric }
        : undefined,
    [spec, isolated],
  );
  const base = useSeries(spec.target, range);
  const extra = useSeries(appTarget, range);

  const series = useMemo<ChartSeries[]>(() => {
    const result: ChartSeries[] = [];
    if (base.data !== undefined) {
      result.push({ id: spec.id, label: spec.title, color: 0, points: base.data.points });
    }
    if (isolated !== undefined && extra.data !== undefined) {
      result.push({ id: `app:${isolated}`, label: isolated, color: 1, points: extra.data.points });
    }
    return result;
  }, [base.data, extra.data, spec, isolated]);
  const gaps = base.data?.gaps ?? [];
  const empty = series.every((entry) => entry.points.length === 0) && gaps.length === 0;
  const error = base.error ?? extra.error;
  const isPending = base.isPending;

  let body: ReactNode;
  if (isPending) {
    body = <LoadingState label={`Loading ${spec.title}`} className="h-32" />;
  } else if (error !== null) {
    body = <ErrorState title={`Could not load ${spec.title}`}>{errorMessage(error)}</ErrorState>;
  } else if (empty) {
    body = <EmptyState title="No data in this range" className="h-32 py-4" />;
  } else {
    body = (
      <TimeSeriesChart
        label={`${spec.title} over time`}
        series={series}
        range={range}
        gaps={gaps}
        group="history"
        formatValue={spec.formatValue}
        onBrush={onBrush}
        className="m-3 h-32 w-auto"
        {...(spec.yMax === undefined ? {} : { yMax: spec.yMax })}
        {...(spec.step === undefined ? {} : { step: spec.step })}
      />
    );
  }
  return (
    <Panel
      title={spec.title}
      aside={
        isolated === undefined ? null : (
          <span className="text-text-muted text-xs">Isolated: {isolated}</span>
        )
      }
    >
      {body}
    </Panel>
  );
}

/** Synchronized charts over one range; dragging on any of them zooms all. */
export function ChartStack(props: ChartProps) {
  const cpu = useSeries(CPU.target, props.range);
  if (cpu.isPending) {
    return <LoadingState label="Loading charts" />;
  }
  if (cpu.isError) {
    return <ErrorState title="Could not load history">{errorMessage(cpu.error)}</ErrorState>;
  }
  if (cpu.data.points.length === 0 && cpu.data.gaps.length === 0) {
    return (
      <EmptyState title="No history in this range yet" className="rounded-md border bg-surface-1">
        Data is being collected. Charts appear as soon as the first samples are recorded, usually
        within a minute of the app starting. If you picked an older range, try a wider one.
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {CHARTS.map((spec) => (
        <HistoryChart key={spec.id} spec={spec} {...props} />
      ))}
    </div>
  );
}
