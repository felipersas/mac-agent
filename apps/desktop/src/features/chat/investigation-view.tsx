import type { Investigation } from "@mac-agent/shared";
import { SeverityLabel } from "@/components/state.tsx";

const CONFIDENCE = { low: "warn", medium: "warn", high: "ok" } as const;
const RISK_LABELS = { none: "No risk", low: "Low risk", medium: "Some risk" } as const;

/**
 * The structured result of an investigation: what was examined, what each
 * branch found, what was ruled out and what the user could do. The written
 * conclusion is rendered above it as the answer.
 */
export function InvestigationView(props: {
  investigation: Investigation;
  onCite: (evidenceId: string) => void;
}) {
  const { plan, aspectStatus, findings, conclusion } = props.investigation;
  return (
    <section
      aria-label="Investigation"
      className="flex flex-col gap-3 rounded-md border bg-surface-1 p-3"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <SeverityLabel
          level={conclusion.cause === null ? "warn" : CONFIDENCE[conclusion.confidence]}
        >
          {conclusion.cause === null
            ? "No cause found"
            : `Likely cause: ${conclusion.cause} (${conclusion.confidence} confidence)`}
        </SeverityLabel>
        <ul aria-label="Aspects examined" className="flex flex-wrap gap-1.5 text-xs">
          {plan.map((aspect) => (
            <li key={aspect.id} title={aspect.brief} className="rounded-sm border px-1.5">
              {aspect.id}
              {aspectStatus[aspect.id] === "failed" ? " (could not be examined)" : ""}
            </li>
          ))}
        </ul>
      </div>

      {findings.length === 0 ? null : (
        <table className="w-full text-left">
          <caption className="sr-only">Findings</caption>
          <thead className="text-text-muted text-xs">
            <tr>
              <th className="w-20 font-medium">Aspect</th>
              <th className="font-medium">Finding</th>
              <th className="w-24 font-medium">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {findings.map((finding) => (
              <tr key={`${finding.aspect}:${finding.claim}`} className="border-t align-top">
                <td className="py-1 text-text-muted">{finding.aspect}</td>
                <td className="py-1 pr-2">{finding.claim}</td>
                <td className="py-1">
                  {finding.evidenceIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      aria-label={`Evidence ${id.replace("ev_", "")}`}
                      onClick={() => props.onCite(id)}
                      className="mr-1 rounded-sm border bg-surface-2 px-1 font-mono text-text-muted text-xs hover:text-text"
                    >
                      {id.replace("ev_", "")}
                    </button>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {conclusion.ruledOut.length === 0 ? null : (
        <div>
          <h3 className="font-medium text-text-muted text-xs uppercase tracking-wide">
            Considered and ruled out
          </h3>
          <ul className="list-disc pl-4">
            {conclusion.ruledOut.map((item) => (
              <li key={item.subject}>
                <span className="font-medium">{item.subject}</span>: {item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {conclusion.unknowns.length === 0 ? null : (
        <div>
          <h3 className="font-medium text-text-muted text-xs uppercase tracking-wide">
            Could not be determined
          </h3>
          <ul className="list-disc pl-4">
            {conclusion.unknowns.map((unknown) => (
              <li key={unknown}>{unknown}</li>
            ))}
          </ul>
        </div>
      )}

      {conclusion.recommendations.length === 0 ? null : (
        <div>
          <h3 className="font-medium text-text-muted text-xs uppercase tracking-wide">
            What you could do (nothing is done for you)
          </h3>
          <ul className="flex flex-col gap-1.5">
            {conclusion.recommendations.map((item) => (
              <li key={item.title} className="rounded-md border bg-bg px-2 py-1.5">
                <p className="font-medium">{item.title}</p>
                <p className="text-text-muted">{item.why}</p>
                <p className="text-xs">
                  Expected effect: {item.expectedEffect} · {RISK_LABELS[item.risk]}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
