import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { MetricTabs } from "@/components/metric-tabs.tsx";
import { Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/state.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table.tsx";
import { formatPercent } from "@/lib/format.ts";
import { errorMessage, type TopEntry, type TopMetric } from "@/lib/ipc.ts";
import { formatTopValue } from "@/lib/metrics.ts";
import { useTopConsumers } from "./queries.ts";

export interface AppRow {
  readonly key: string;
  readonly avg: number;
  readonly share: number;
  readonly processes: readonly TopEntry[];
}

/** Sums processes into applications by `appGroup ?? name`, largest first. */
export function groupByApp(entries: readonly TopEntry[]): AppRow[] {
  const groups = new Map<string, TopEntry[]>();
  for (const entry of entries) {
    const key = entry.appGroup ?? entry.name;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const sum = (items: readonly TopEntry[], pick: (entry: TopEntry) => number | null) =>
    items.reduce((total, entry) => total + (pick(entry) ?? 0), 0);
  return [...groups]
    .map(([key, processes]) => ({
      key,
      avg: sum(processes, (entry) => entry.avg),
      share: sum(processes, (entry) => entry.share),
      processes: [...processes].sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0)),
    }))
    .sort((a, b) => b.avg - a.avg || a.key.localeCompare(b.key));
}

const VISIBLE_APPS = 10;

function ConsumerRows(props: { metric: TopMetric; rows: readonly AppRow[] }) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="h-7">Application</TableHead>
          <TableHead className="h-7 text-right">Usage</TableHead>
          <TableHead className="h-7 text-right">Share</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.rows.map((row) => {
          const open = expanded.has(row.key);
          const expandable = row.processes.length > 1;
          return (
            <Fragment key={row.key}>
              <TableRow className="h-7">
                <TableCell className="py-0">
                  {expandable ? (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${open ? "Collapse" : "Expand"} ${row.key}`}
                      onClick={() => toggle(row.key)}
                      className="flex items-center gap-1.5 rounded-sm"
                    >
                      {open ? (
                        <ChevronDown aria-hidden="true" className="size-3.5" />
                      ) : (
                        <ChevronRight aria-hidden="true" className="size-3.5" />
                      )}
                      <span>{row.key}</span>
                      <span className="text-text-muted text-xs">
                        {row.processes.length} processes
                      </span>
                    </button>
                  ) : (
                    <span className="pl-5">{row.key}</span>
                  )}
                </TableCell>
                <TableCell className="py-0 text-right font-mono tabular-nums">
                  {formatTopValue(props.metric, row.avg)}
                </TableCell>
                <TableCell className="py-0 text-right font-mono tabular-nums text-text-muted">
                  {formatPercent(row.share * 100)}
                </TableCell>
              </TableRow>
              {open
                ? row.processes.map((process) => (
                    <TableRow
                      key={process.identityId ?? process.name}
                      className="h-7 bg-surface-2"
                      data-process={process.name}
                    >
                      <TableCell className="py-0 pl-9 font-mono text-text-muted text-xs">
                        {process.name}
                      </TableCell>
                      <TableCell className="py-0 text-right font-mono tabular-nums">
                        {formatTopValue(props.metric, process.avg)}
                      </TableCell>
                      <TableCell className="py-0 text-right font-mono tabular-nums text-text-muted">
                        {formatPercent((process.share ?? 0) * 100)}
                      </TableCell>
                    </TableRow>
                  ))
                : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** Applications using the most right now; expand one to see its processes. */
export function TopConsumers() {
  const [metric, setMetric] = useState<TopMetric>("cpu");
  const top = useTopConsumers(metric);
  const rows = useMemo(
    () => (top.data === undefined ? [] : groupByApp(top.data).slice(0, VISIBLE_APPS)),
    [top.data],
  );
  let body: ReactNode;
  if (top.isPending) {
    body = <LoadingState label="Loading top consumers" />;
  } else if (top.isError) {
    body = <ErrorState title="Could not read top consumers">{errorMessage(top.error)}</ErrorState>;
  } else if (rows.length === 0) {
    body = (
      <EmptyState title="No usage recorded yet">
        Consumers appear after the first samples, a few seconds after the app starts.
      </EmptyState>
    );
  } else {
    body = <ConsumerRows key={metric} metric={metric} rows={rows} />;
  }
  return (
    <Panel
      title="Top consumers, last 15 seconds"
      aside={<MetricTabs value={metric} onChange={setMetric} />}
    >
      <div role="tabpanel" aria-label={`Top consumers by ${metric}`}>
        {body}
      </div>
    </Panel>
  );
}
