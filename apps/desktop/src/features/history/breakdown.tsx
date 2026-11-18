import { type ReactNode, useState } from "react";
import { MetricTabs } from "@/components/metric-tabs.tsx";
import { Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/state.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table.tsx";
import { formatPercent } from "@/lib/format.ts";
import { errorMessage, type TopMetric } from "@/lib/ipc.ts";
import { formatTopValue } from "@/lib/metrics.ts";
import type { TimeRange } from "@/lib/range.ts";
import { useBreakdown } from "./queries.ts";

/** Applications ranked over the selected range, with a toggle to isolate one in the charts. */
export function Breakdown(props: {
  range: TimeRange;
  app: string | undefined;
  onIsolate: (app: string | undefined) => void;
}) {
  const [metric, setMetric] = useState<TopMetric>("cpu");
  const breakdown = useBreakdown(metric, props.range);

  let body: ReactNode;
  if (breakdown.isPending) {
    body = <LoadingState label="Loading the application breakdown" />;
  } else if (breakdown.isError) {
    body = (
      <ErrorState title="Could not load the breakdown">{errorMessage(breakdown.error)}</ErrorState>
    );
  } else if (breakdown.data.length === 0) {
    body = <EmptyState title="No application usage in this range" />;
  } else {
    body = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="h-7">Application</TableHead>
            <TableHead className="h-7 text-right">Average</TableHead>
            <TableHead className="h-7 text-right">Peak</TableHead>
            <TableHead className="h-7 text-right">Share</TableHead>
            <TableHead className="h-7 text-right">Charts</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {breakdown.data.map((entry) => {
            const name = entry.appGroup ?? entry.name;
            const isolated = props.app === name;
            return (
              <TableRow key={name} className="h-7" data-isolated={isolated}>
                <TableCell className="py-0">{name}</TableCell>
                <TableCell className="py-0 text-right font-mono tabular-nums">
                  {formatTopValue(metric, entry.avg)}
                </TableCell>
                <TableCell className="py-0 text-right font-mono tabular-nums">
                  {formatTopValue(metric, entry.max)}
                </TableCell>
                <TableCell className="py-0 text-right font-mono tabular-nums text-text-muted">
                  {formatPercent((entry.share ?? 0) * 100)}
                </TableCell>
                <TableCell className="py-0 text-right">
                  <Button
                    type="button"
                    size="xs"
                    variant={isolated ? "default" : "outline"}
                    aria-pressed={isolated}
                    aria-label={`Isolate ${name}`}
                    onClick={() => props.onIsolate(isolated ? undefined : name)}
                  >
                    {isolated ? "Isolated" : "Isolate"}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  }

  return (
    <Panel
      title="Applications in this range"
      aside={
        <div className="flex items-center gap-2">
          {props.app === undefined ? null : (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => props.onIsolate(undefined)}
            >
              Show all applications
            </Button>
          )}
          <MetricTabs value={metric} onChange={setMetric} />
        </div>
      }
    >
      <div role="tabpanel" aria-label={`Applications by ${metric}`}>
        {body}
      </div>
    </Panel>
  );
}
