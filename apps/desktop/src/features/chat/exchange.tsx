import type { Exchange } from "@mac-agent/shared";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { SpecChart } from "@/components/charts/spec-chart.tsx";
import { SeverityLabel } from "@/components/state.tsx";
import { Button } from "@/components/ui/button.tsx";
import { cn } from "@/lib/utils.ts";
import { AnswerText } from "./answer-text.tsx";
import { InvestigationView } from "./investigation-view.tsx";
import { useRunStream } from "./queries.ts";
import { currentStep } from "./run-view.ts";
import { useChatStore } from "./store.ts";

const STEP_LABELS = {
  prepare: "Getting ready",
  agent: "Thinking",
  tools: "Reading the recorded history",
  finalize: "Writing the answer",
  triage: "Planning the investigation",
  investigate: "Examining in parallel",
  synthesize: "Drawing the conclusion",
} as const;

export const CONTINUE_PROMPT = "Continue from where you left off.";

function formatCost(costUsd: number | null): string {
  if (costUsd === null) {
    return "cost unknown for this model";
  }
  return costUsd === 0 ? "$0" : `$${costUsd < 0.01 ? costUsd.toFixed(4) : costUsd.toFixed(2)}`;
}

/** One question and what came of it: streaming, answered, stopped, cut short or failed. */
export function ExchangeView(props: {
  exchange: Exchange;
  threadId: string;
  onAsk: (input: string) => void;
}) {
  const { run, failure } = props.exchange;
  const running = run.status === "running";
  // Only a run in progress needs its stream; past ones load it when traced.
  useRunStream(running ? run.id : null, props.threadId);
  const live = useChatStore((state) => state.runs[run.id]);
  const traced = useChatStore((state) => state.tracedRunId === run.id);
  const trace = useChatStore((state) => state.trace);
  const [showUsage, setShowUsage] = useState(false);

  const answer = props.exchange.answer ?? live?.answer ?? null;
  const investigation = props.exchange.investigation ?? live?.investigation ?? null;
  const draft = answer === null ? (live?.draft ?? "") : "";
  const step = live === undefined ? null : currentStep(live);
  const tokens = run.totals.inputTokens + run.totals.outputTokens;

  return (
    <article
      aria-label={`Question: ${run.input}`}
      className={cn("flex flex-col gap-2 rounded-md p-2", traced && "bg-surface-1")}
    >
      <p className="self-end rounded-md bg-surface-2 px-3 py-1.5">{run.input}</p>

      {answer !== null ? (
        <AnswerText
          text={answer.text}
          citations={answer.citations}
          onCite={(id) => trace(run.id, id)}
        />
      ) : draft !== "" ? (
        <AnswerText text={draft} />
      ) : null}
      {investigation === null ? null : (
        <InvestigationView investigation={investigation} onCite={(id) => trace(run.id, id)} />
      )}
      {investigation === null && live !== undefined && live.plan.length > 0 ? (
        <p className="text-text-muted text-xs">
          Examining: {live.plan.map((aspect) => aspect.id).join(", ")}
        </p>
      ) : null}
      {answer?.charts.map((chart) => (
        <SpecChart key={chart.id} spec={chart} />
      ))}

      {running ? (
        <output className="text-text-muted text-xs" aria-live="polite">
          {step === null ? "Starting…" : `${STEP_LABELS[step]}…`}
        </output>
      ) : null}

      {run.status === "cancelled" ? (
        <SeverityLabel level="warn">Stopped{draft === "" ? " before answering" : ""}</SeverityLabel>
      ) : null}

      {props.exchange.budgetExhausted !== null ? (
        <div className="flex items-center gap-2">
          <SeverityLabel level="warn">Incomplete: a limit for one answer was reached</SeverityLabel>
          <Button
            size="sm"
            variant="outline"
            className="h-6"
            onClick={() => props.onAsk(CONTINUE_PROMPT)}
          >
            Continue
          </Button>
        </div>
      ) : null}

      {failure !== null ? (
        <div role="alert" className="flex flex-col items-start gap-1.5">
          <SeverityLabel level="crit">{failure.message}</SeverityLabel>
          {failure.code === "unconfigured" || failure.code === "auth" ? (
            <Link to="/settings" className="text-brand text-xs hover:underline">
              Open provider settings
            </Link>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-6"
              onClick={() => props.onAsk(run.input)}
            >
              Try again
            </Button>
          )}
        </div>
      ) : null}

      {running ? null : (
        <footer className="flex items-center gap-3 text-text-muted text-xs">
          <button
            type="button"
            className="hover:text-text"
            aria-pressed={traced}
            onClick={() => trace(traced ? null : run.id)}
          >
            {traced ? "Hide steps" : "Show steps"}
          </button>
          <button
            type="button"
            className="hover:text-text"
            aria-expanded={showUsage}
            onClick={() => setShowUsage(!showUsage)}
          >
            Usage
          </button>
          {showUsage ? (
            <span data-metric>
              {tokens.toLocaleString("en-US")} tokens · {formatCost(run.totals.costUsd)}
            </span>
          ) : null}
          {answer !== null && answer.uncitedNumbers.length > 0 ? (
            <span title={`Without a citation: ${answer.uncitedNumbers.join(", ")}`}>
              {answer.uncitedNumbers.length} figure{answer.uncitedNumbers.length === 1 ? "" : "s"}{" "}
              without evidence
            </span>
          ) : null}
        </footer>
      )}
    </article>
  );
}
