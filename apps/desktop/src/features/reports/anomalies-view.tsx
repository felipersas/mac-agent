import { ANOMALY_LABELS, type Anomaly } from "@mac-agent/shared";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState, SeverityLabel } from "@/components/state.tsx";
import { Button } from "@/components/ui/button.tsx";
import { formatDateTime, formatDuration } from "@/lib/format.ts";
import { errorMessage } from "@/lib/ipc.ts";
import {
  useAnomalies,
  useDismissAnomaly,
  useInvestigateAnomaly,
  useMutedKinds,
  useMuteKinds,
} from "./queries.ts";

const SEVERITY = { info: "ok", warning: "warn", critical: "crit" } as const;
const SEVERITY_LABELS = { info: "Info", warning: "Warning", critical: "Critical" } as const;

/** The question an investigation of this anomaly starts from. */
export function investigationQuestion(anomaly: Anomaly): string {
  const when = `${formatDateTime(anomaly.startedAt)} to ${
    anomaly.endedAt === null ? "now" : formatDateTime(anomaly.endedAt)
  }`;
  return `Investigate this detected problem: ${anomaly.summary} It was active from ${when}.`;
}

function AnomalyRow({ anomaly, muted }: { anomaly: Anomaly; muted: boolean }) {
  const navigate = useNavigate();
  const dismiss = useDismissAnomaly();
  const investigate = useInvestigateAnomaly();
  const lasted = (anomaly.endedAt ?? anomaly.lastSeenAt) - anomaly.startedAt;
  return (
    <li
      className="flex flex-col gap-1 border-b px-3 py-2 last:border-b-0"
      aria-label={anomaly.summary}
    >
      <div className="flex items-center gap-2">
        <SeverityLabel level={SEVERITY[anomaly.severity]}>
          {SEVERITY_LABELS[anomaly.severity]}
        </SeverityLabel>
        <span className="font-medium">{ANOMALY_LABELS[anomaly.kind]}</span>
        <span className="text-text-muted">
          {anomaly.subject === "system" ? "" : anomaly.subject}
        </span>
        <span className="ml-auto text-text-muted text-xs" data-metric>
          {formatDateTime(anomaly.startedAt)} ·{" "}
          {anomaly.endedAt === null ? "still active" : `lasted ${formatDuration(lasted)}`}
        </span>
      </div>
      <p>{anomaly.summary}</p>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-6"
          disabled={investigate.isPending}
          onClick={() =>
            investigate.mutate(investigationQuestion(anomaly), {
              onSuccess: (thread) => void navigate({ to: "/chat", search: { thread } }),
            })
          }
        >
          Investigate
        </Button>
        {anomaly.dismissed ? (
          <span className="text-text-muted text-xs">Dismissed</span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="h-6"
            onClick={() => dismiss.mutate(anomaly.id)}
          >
            Dismiss
          </Button>
        )}
        {muted ? <span className="text-text-muted text-xs">This kind is muted</span> : null}
        {investigate.isError ? <span role="alert">{errorMessage(investigate.error)}</span> : null}
      </div>
    </li>
  );
}

/** What the detectors found: listed, dismissible, and one click from an investigation. */
export function AnomaliesView() {
  const [showDismissed, setShowDismissed] = useState(false);
  const anomalies = useAnomalies(showDismissed);
  const muted = useMutedKinds();
  const mute = useMuteKinds();
  const mutedKinds = muted.data?.kinds ?? [];
  const kinds = [...new Set((anomalies.data ?? []).map((anomaly) => anomaly.kind))];

  return (
    <Panel
      title="Detected anomalies"
      aside={
        <label className="flex items-center gap-1.5 text-text-muted text-xs">
          <input
            type="checkbox"
            checked={showDismissed}
            onChange={(event) => setShowDismissed(event.target.checked)}
          />
          Show dismissed
        </label>
      }
    >
      {anomalies.isPending ? <LoadingState label="Loading anomalies" /> : null}
      {anomalies.isError ? (
        <ErrorState title="Could not load anomalies">{errorMessage(anomalies.error)}</ErrorState>
      ) : null}
      {anomalies.data?.length === 0 ? (
        <EmptyState title="Nothing unusual detected">
          The app checks the recorded history every minute for sustained CPU, growing memory, memory
          pressure, shrinking disk space, battery drain, heat and new login items. This works
          without a model.
        </EmptyState>
      ) : null}
      <ul>
        {anomalies.data?.map((anomaly) => (
          <AnomalyRow
            key={anomaly.id}
            anomaly={anomaly}
            muted={mutedKinds.includes(anomaly.kind)}
          />
        ))}
      </ul>
      {kinds.length === 0 ? null : (
        <fieldset className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-xs">
          <legend className="sr-only">Muted kinds</legend>
          <span className="text-text-muted">Mute notifications for:</span>
          {kinds.map((kind) => (
            <label key={kind} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={mutedKinds.includes(kind)}
                onChange={(event) =>
                  mute.mutate(
                    event.target.checked
                      ? [...mutedKinds, kind]
                      : mutedKinds.filter((other) => other !== kind),
                  )
                }
              />
              {ANOMALY_LABELS[kind]}
            </label>
          ))}
        </fieldset>
      )}
    </Panel>
  );
}
