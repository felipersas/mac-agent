import type { ChartSpec } from "@mac-agent/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { TimeSeriesChart } from "@/components/charts/time-series-chart.tsx";
import { formatBytes, formatDateTime, formatPercent, formatScore } from "@/lib/format.ts";
import { commands, type SeriesTarget } from "@/lib/ipc.ts";
import { PRESSURE_LABELS, THERMAL_LABELS, toSeriesData } from "@/lib/metrics.ts";

interface Plot {
  readonly target: SeriesTarget;
  readonly format: (value: number) => string;
  readonly yMax?: number;
  readonly step?: boolean;
}

const level = (labels: readonly string[]) => (value: number) => labels[Math.round(value)] ?? "";

/** How to fetch and label what a chart spec asks for. */
export function plotFor(spec: ChartSpec): Plot {
  const app = spec.application;
  switch (spec.metric) {
    case "cpu":
      return app === null
        ? { target: { kind: "system", metric: "cpuPct" }, format: formatPercent, yMax: 100 }
        : { target: { kind: "app", appGroup: app, metric: "cpu" }, format: formatPercent };
    case "memory":
      return {
        target:
          app === null
            ? { kind: "system", metric: "memUsed" }
            : { kind: "app", appGroup: app, metric: "memory" },
        format: formatBytes,
      };
    case "energy":
      return {
        target:
          app === null
            ? { kind: "allProcesses", metric: "energy" }
            : { kind: "app", appGroup: app, metric: "energy" },
        format: formatScore,
      };
    case "memoryPressure":
      return {
        target: { kind: "system", metric: "memPressure" },
        format: level(PRESSURE_LABELS),
        yMax: 2,
        step: true,
      };
    case "thermal":
      return {
        target: { kind: "system", metric: "thermalState" },
        format: level(THERMAL_LABELS),
        yMax: 3,
        step: true,
      };
    case "battery":
      return { target: { kind: "system", metric: "batteryPct" }, format: formatPercent, yMax: 100 };
    case "diskFree":
      return { target: { kind: "system", metric: "diskFree" }, format: formatBytes };
  }
}

/**
 * A chart described by a spec (from an answer or a report). The spec says
 * what to plot; the values are read here from the recorded history.
 */
export function SpecChart({ spec }: { spec: ChartSpec }) {
  const plot = useMemo(() => plotFor(spec), [spec]);
  const range = useMemo(() => ({ fromMs: spec.fromMs, toMs: spec.toMs }), [spec.fromMs, spec.toMs]);
  const series = useQuery({
    queryKey: ["chart", spec.id, plot.target, range],
    queryFn: async () =>
      toSeriesData(
        await commands.querySeries({ target: plot.target, fromMs: range.fromMs, toMs: range.toMs }),
      ),
  });
  const lines = useMemo(
    () => [
      {
        id: spec.id,
        label: spec.application ?? "System",
        color: 0,
        points: series.data?.points ?? [],
      },
    ],
    [spec.id, spec.application, series.data],
  );
  return (
    <figure className="rounded-md border bg-surface-1">
      <figcaption className="flex h-8 items-center justify-between gap-2 border-b px-3">
        <span className="truncate font-medium">{spec.title}</span>
        <Link
          to="/history"
          search={{ from: spec.fromMs, to: spec.toMs }}
          className="shrink-0 text-brand text-xs hover:underline"
        >
          Open in History
        </Link>
      </figcaption>
      {series.isError ? (
        <p role="alert" className="p-3 text-text-muted">
          Could not load the data for this chart.
        </p>
      ) : series.data !== undefined && series.data.points.length === 0 ? (
        <p className="p-3 text-text-muted">No data was recorded in this period.</p>
      ) : (
        <TimeSeriesChart
          label={`${spec.title}, ${formatDateTime(spec.fromMs)} to ${formatDateTime(spec.toMs)}`}
          series={lines}
          range={range}
          gaps={series.data?.gaps ?? []}
          formatValue={plot.format}
          {...(plot.yMax === undefined ? {} : { yMax: plot.yMax })}
          {...(plot.step === undefined ? {} : { step: plot.step })}
          className="h-40 p-1"
        />
      )}
    </figure>
  );
}
