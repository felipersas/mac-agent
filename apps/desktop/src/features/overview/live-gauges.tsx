import type { ReactNode } from "react";
import { Meter, Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState, SeverityLabel } from "@/components/state.tsx";
import { formatBytes, formatPercent } from "@/lib/format.ts";
import { errorMessage, type LiveSnapshot } from "@/lib/ipc.ts";
import { PRESSURE_LABELS, severity, THERMAL_LABELS } from "@/lib/metrics.ts";
import { useLiveSnapshot } from "./queries.ts";

function Gauge(props: { label: string; children: ReactNode; meter?: number | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border bg-surface-1 p-3">
      <dt className="text-text-muted text-xs">{props.label}</dt>
      <dd className="m-0 flex flex-col gap-1.5 font-mono tabular-nums">
        {props.children}
        {props.meter === undefined || props.meter === null ? null : (
          <Meter fraction={props.meter} />
        )}
      </dd>
    </div>
  );
}

function fraction(value: number | null, total: number | null): number | null {
  return value === null || total === null || total <= 0 ? null : value / total;
}

function Level(props: { level: number | null; labels: readonly string[] }) {
  if (props.level === null) {
    return <span>–</span>;
  }
  return (
    <SeverityLabel level={severity(props.level, props.labels.length)}>
      {props.labels[props.level] ?? `Level ${props.level}`}
    </SeverityLabel>
  );
}

function Gauges({ snapshot }: { snapshot: LiveSnapshot }) {
  const memory = fraction(snapshot.memUsed, snapshot.memTotal);
  return (
    <dl className="m-0 grid grid-cols-2 gap-2 lg:grid-cols-3">
      <Gauge label="CPU" meter={snapshot.cpuPct === null ? null : snapshot.cpuPct / 100}>
        <span className="text-lg">{formatPercent(snapshot.cpuPct)}</span>
      </Gauge>
      <Gauge label="Memory" meter={memory}>
        <span className="text-lg">
          {formatBytes(snapshot.memUsed)}{" "}
          <span className="text-sm text-text-muted">of {formatBytes(snapshot.memTotal)}</span>
        </span>
      </Gauge>
      <Gauge label="Memory pressure">
        <Level level={snapshot.memPressure} labels={PRESSURE_LABELS} />
      </Gauge>
      <Gauge label="Disk free">
        <span className="text-lg">{formatBytes(snapshot.diskFree)}</span>
      </Gauge>
      <Gauge
        label="Battery"
        meter={snapshot.batteryPct === null ? null : snapshot.batteryPct / 100}
      >
        {snapshot.batteryPct === null ? (
          <span className="text-lg">No battery</span>
        ) : (
          <span className="text-lg">
            {formatPercent(snapshot.batteryPct)}{" "}
            <span className="text-sm text-text-muted">
              {snapshot.onAc === true ? "Plugged in" : "On battery"}
            </span>
          </span>
        )}
      </Gauge>
      <Gauge label="Thermal state">
        <Level level={snapshot.thermalState} labels={THERMAL_LABELS} />
      </Gauge>
    </dl>
  );
}

/** Current system values, refreshed every 5 seconds while the window is visible. */
export function LiveGauges() {
  const live = useLiveSnapshot();
  let body: ReactNode;
  if (live.isPending) {
    body = <LoadingState label="Loading live values" />;
  } else if (live.isError) {
    body = <ErrorState title="Could not read live values">{errorMessage(live.error)}</ErrorState>;
  } else if (live.data === null) {
    body = (
      <EmptyState title="Waiting for the first sample">
        The first measurement is recorded a few seconds after the app starts.
      </EmptyState>
    );
  } else {
    body = <Gauges snapshot={live.data} />;
  }
  return (
    <section aria-label="Live values" className="flex flex-col gap-2">
      {live.data === null || live.data === undefined ? <Panel title="Live">{body}</Panel> : body}
    </section>
  );
}
