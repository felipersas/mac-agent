import type { Fact, Report } from "@mac-agent/shared";
import Markdown from "react-markdown";
import { SpecChart } from "@/components/charts/spec-chart.tsx";
import { Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState, SeverityLabel } from "@/components/state.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  formatBytes,
  formatBytesDelta,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatScore,
} from "@/lib/format.ts";
import { errorMessage } from "@/lib/ipc.ts";
import { cn } from "@/lib/utils.ts";
import {
  useDeleteReport,
  useGenerateReport,
  useReport,
  useReportSchedule,
  useReports,
  useSaveReportSchedule,
} from "./queries.ts";

const WEEK_MS = 7 * 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A fact's value, formatted by its unit. */
export function factValue(fact: Pick<Fact, "value" | "unit">): string {
  if (typeof fact.value === "string") {
    return fact.value;
  }
  switch (fact.unit) {
    case "percent":
      return formatPercent(fact.value);
    case "bytes":
      return formatBytes(fact.value);
    case "duration":
      return formatDuration(fact.value);
    case "score":
      return formatScore(fact.value);
    default:
      return String(Math.round(fact.value));
  }
}

/** Change against the previous period, signed, or a dash when there is none. */
export function factDelta(fact: Fact): string {
  if (fact.delta === null || typeof fact.value === "string") {
    return "–";
  }
  if (fact.unit === "bytes") {
    return formatBytesDelta(fact.delta);
  }
  const magnitude = factValue({ value: Math.abs(fact.delta), unit: fact.unit });
  return fact.delta === 0 ? magnitude : `${fact.delta > 0 ? "+" : "−"}${magnitude}`;
}

function ReportViewer({ report, onDeleted }: { report: Report; onDeleted: () => void }) {
  const remove = useDeleteReport();
  const tokens = report.usage.inputTokens + report.usage.outputTokens;
  return (
    <article aria-label={report.title} className="flex min-w-0 flex-1 flex-col gap-3">
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-base">{report.title}</h2>
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          disabled={remove.isPending}
          onClick={() => remove.mutate(report.id, { onSuccess: onDeleted })}
        >
          Delete report
        </Button>
      </header>
      {report.writtenByModel ? null : (
        <SeverityLabel level="warn">
          No narrative: this report was produced without a language model
        </SeverityLabel>
      )}
      <div className="flex flex-col gap-2 leading-relaxed [&_li]:ml-4 [&_ul]:list-disc">
        <Markdown>{report.narrative}</Markdown>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {report.charts.map((chart) => (
          <SpecChart key={chart.id} spec={chart} />
        ))}
      </div>
      <Panel
        title="Figures"
        aside={<span className="text-text-muted text-xs">vs. previous period</span>}
      >
        <table className="w-full">
          <tbody>
            {report.facts.map((fact) => (
              <tr key={fact.id} className="h-7 border-b last:border-b-0">
                <th scope="row" className="px-3 text-left font-normal">
                  {fact.label}
                </th>
                <td className="px-3 text-right font-mono">{factValue(fact)}</td>
                <td className="w-28 px-3 text-right font-mono text-text-muted">
                  {factDelta(fact)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <p className="text-text-muted text-xs" data-metric>
        Created {formatDateTime(report.createdAt)} ·{" "}
        {report.usage.modelCalls === 0
          ? "no model was used"
          : `${tokens.toLocaleString("en-US")} tokens · ${
              report.usage.costUsd === null ? "cost unknown" : `$${report.usage.costUsd.toFixed(4)}`
            }`}
      </p>
    </article>
  );
}

function Schedule() {
  const schedule = useReportSchedule();
  const save = useSaveReportSchedule();
  if (schedule.data === undefined) {
    return null;
  }
  const { enabled, weekday, hour } = schedule.data;
  return (
    <label className="flex items-center gap-1.5 text-text-muted text-xs">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(event) => save.mutate({ ...schedule.data, enabled: event.target.checked })}
      />
      Weekly report every {WEEKDAYS[weekday]} at {String(hour).padStart(2, "0")}:00
    </label>
  );
}

/** The report library and the viewer of the selected report. */
export function ReportsView(props: {
  selectedId: string | undefined;
  onSelect: (id?: string) => void;
}) {
  const reports = useReports();
  const generate = useGenerateReport();
  const selected = useReport(props.selectedId ?? reports.data?.[0]?.id);
  const lastWeek = () => {
    const toMs = Date.now();
    generate.mutate(
      { fromMs: toMs - WEEK_MS, toMs },
      { onSuccess: (report) => props.onSelect(report.id) },
    );
  };
  return (
    <div className="flex gap-4">
      <nav aria-label="Report library" className="flex w-64 shrink-0 flex-col gap-2">
        <Button size="sm" className="h-7" disabled={generate.isPending} onClick={lastWeek}>
          {generate.isPending ? "Writing the report…" : "Generate for the last 7 days"}
        </Button>
        <Schedule />
        {generate.isError ? <p role="alert">{errorMessage(generate.error)}</p> : null}
        {reports.isPending ? <LoadingState label="Loading reports" /> : null}
        {reports.isError ? (
          <ErrorState title="Could not load reports">{errorMessage(reports.error)}</ErrorState>
        ) : null}
        <ul className="flex flex-col gap-0.5">
          {reports.data?.map((report) => (
            <li key={report.id}>
              <button
                type="button"
                aria-current={report.id === selected.data?.id ? "true" : undefined}
                onClick={() => props.onSelect(report.id)}
                className={cn(
                  "w-full rounded-md px-2 py-1 text-left hover:bg-surface-2",
                  report.id === selected.data?.id && "bg-surface-3",
                )}
              >
                <span className="block truncate">
                  {report.kind === "weekly" ? "Weekly" : "On demand"} ·{" "}
                  {formatDateTime(report.toMs)}
                </span>
                <span className="block text-text-muted text-xs">
                  {formatDuration(report.toMs - report.fromMs)} ending then
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {reports.data?.length === 0 ? (
        <EmptyState title="No reports yet" className="flex-1">
          A report summarizes a period with figures computed from the recorded history, charts, and
          a short narrative. Every number in it comes from the data, never from the model.
        </EmptyState>
      ) : selected.data === undefined ? (
        selected.isError ? (
          <ErrorState title="Could not load this report">{errorMessage(selected.error)}</ErrorState>
        ) : null
      ) : (
        <ReportViewer report={selected.data} onDeleted={() => props.onSelect(undefined)} />
      )}
    </div>
  );
}
