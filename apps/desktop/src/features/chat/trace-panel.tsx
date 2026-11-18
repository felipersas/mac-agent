import { useEffect, useRef, useState } from "react";
import { SeverityLabel } from "@/components/state.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { formatDuration } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { useRunDetail, useRunStream } from "./queries.ts";
import { branchesOf, type RunView, type ToolView } from "./run-view.ts";
import { useChatStore } from "./store.ts";

const STEP_LABELS = {
  prepare: "Prepare",
  agent: "Model",
  tools: "Tools",
  finalize: "Finalize",
  triage: "Plan",
  investigate: "Examine",
  synthesize: "Conclude",
} as const;

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

function ToolCard({ tool, focused }: { tool: ToolView; focused: boolean }) {
  const card = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (focused) {
      card.current?.scrollIntoView({ block: "nearest" });
    }
  }, [focused]);
  return (
    <details
      ref={card}
      open={focused}
      data-evidence={tool.evidenceId ?? undefined}
      className={cn("rounded-md border bg-bg", focused && "border-brand")}
    >
      <summary className="flex h-7 cursor-default items-center gap-2 px-2">
        <span className="font-mono text-xs">{tool.tool}</span>
        {tool.evidenceId === null ? null : (
          <span className="rounded-sm border px-1 font-mono text-text-muted text-xs">
            {tool.evidenceId.replace("ev_", "")}
          </span>
        )}
        <span className="ml-auto text-xs">
          {tool.ok === null ? (
            <span className="text-text-muted">running…</span>
          ) : tool.ok ? (
            <SeverityLabel level="ok">ok</SeverityLabel>
          ) : (
            <SeverityLabel level="warn">no result</SeverityLabel>
          )}
        </span>
      </summary>
      <div className="flex flex-col gap-1 border-t p-2">
        <span className="text-text-muted text-xs">Input</span>
        <pre className="overflow-x-auto font-mono text-xs">{pretty(tool.input)}</pre>
        {tool.ok === null ? null : (
          <>
            <span className="text-text-muted text-xs">Result</span>
            <pre className="max-h-64 overflow-auto font-mono text-xs">{pretty(tool.result)}</pre>
          </>
        )}
      </div>
    </details>
  );
}

/** Exactly what was sent to the model for each call of a run. */
function InspectRequests({ runId }: { runId: string }) {
  const [open, setOpen] = useState(false);
  const detail = useRunDetail(runId, open);
  return (
    <>
      <Button size="sm" variant="outline" className="h-6" onClick={() => setOpen(true)}>
        Inspect what was sent
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Sent to the model</DialogTitle>
            <DialogDescription>
              The exact content of each request of this answer. Names, paths and credentials from
              this Mac appear as placeholders: that is what the provider received.
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
            {detail.isPending ? <p className="text-text-muted">Loading…</p> : null}
            {detail.isError ? <p role="alert">Could not load the requests.</p> : null}
            {detail.data?.modelCalls.map((call, index) => (
              <details key={call.id} open={index === 0} className="rounded-md border">
                <summary className="h-7 cursor-default px-2 leading-7">
                  Request {index + 1} · {call.provider} · {call.model}
                </summary>
                <pre className="overflow-x-auto border-t p-2 font-mono text-xs">
                  {call.payload === null
                    ? "This request is older than 30 days and was removed."
                    : pretty(call.payload)}
                </pre>
              </details>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function elapsed(run: RunView): string {
  if (run.startedAt === null) {
    return "";
  }
  const total = run.steps.reduce((sum, step) => sum + (step.durationMs ?? 0), 0);
  return formatDuration(run.endedAt === null ? total : run.endedAt - run.startedAt);
}

/** The steps of one run, live or past: timeline, tool calls, time and usage. */
export function TracePanel({ runId, threadId }: { runId: string; threadId: string | undefined }) {
  // Replays the stored events of a past run; a live one is already streaming.
  useRunStream(runId, threadId);
  const run = useChatStore((state) => state.runs[runId]);
  const focused = useChatStore((state) => state.focusedEvidence);
  if (run === undefined) {
    return (
      <aside aria-label="Run steps" className="w-80 shrink-0 border-l p-3 text-text-muted">
        Loading steps…
      </aside>
    );
  }
  return (
    <aside
      aria-label="Run steps"
      className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l p-3"
    >
      {/* One lane per parallel branch of an investigation; a chat run has one. */}
      {branchesOf(run).map((branch) => {
        const steps = run.steps.filter((step) => step.branch === branch);
        const tools = run.tools.filter((tool) => tool.branch === branch);
        const title = branch === null ? "Steps" : `Branch: ${branch}`;
        return (
          <section key={branch ?? "main"} aria-label={title} className="flex flex-col gap-1">
            <h2 className="font-medium text-text-muted text-xs uppercase tracking-wide">{title}</h2>
            <ol className="flex flex-col gap-0.5">
              {steps.map((step, index) => {
                const current = run.status === "running" && step.durationMs === null;
                return (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: steps are append-only.
                    key={index}
                    aria-current={current ? "step" : undefined}
                    className={cn(
                      "flex h-6 items-center justify-between rounded-sm px-2",
                      current && "bg-surface-3 font-medium",
                    )}
                  >
                    <span>{STEP_LABELS[step.name]}</span>
                    <span className="text-text-muted text-xs" data-metric>
                      {step.durationMs === null ? "running…" : formatDuration(step.durationMs)}
                    </span>
                  </li>
                );
              })}
            </ol>
            {tools.map((tool) => (
              <ToolCard
                key={tool.callId}
                tool={tool}
                focused={tool.evidenceId !== null && tool.evidenceId === focused}
              />
            ))}
            {branch === null && run.tools.length === 0 ? (
              <p className="text-text-muted">No tool was called.</p>
            ) : null}
          </section>
        );
      })}

      <section className="flex flex-col gap-1">
        <h2 className="font-medium text-text-muted text-xs uppercase tracking-wide">Usage</h2>
        <dl className="grid grid-cols-2 gap-x-2 text-xs" data-metric>
          <dt className="text-text-muted">Elapsed</dt>
          <dd>{elapsed(run)}</dd>
          <dt className="text-text-muted">Model calls</dt>
          <dd>{run.modelCalls}</dd>
          <dt className="text-text-muted">Tokens in / out</dt>
          <dd>
            {run.inputTokens.toLocaleString("en-US")} / {run.outputTokens.toLocaleString("en-US")}
          </dd>
        </dl>
        <InspectRequests runId={runId} />
      </section>
    </aside>
  );
}
