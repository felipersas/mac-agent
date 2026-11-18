import type {
  Answer,
  Aspect,
  BudgetKind,
  FailureCode,
  Investigation,
  RunEvent,
  RunStatus,
  StepName,
} from "@mac-agent/shared";

/** One step of a run, as the trace panel shows it. */
export interface StepView {
  readonly name: StepName;
  readonly startedAt: number;
  readonly durationMs: number | null;
  /** The parallel branch of an investigation, or null for the main line. */
  readonly branch: string | null;
}

export interface ToolView {
  readonly callId: string;
  readonly branch: string | null;
  readonly tool: string;
  readonly input: unknown;
  readonly evidenceId: string | null;
  readonly ok: boolean | null;
  readonly result: unknown;
  readonly durationMs: number | null;
}

/** Everything the UI knows about a run, built only from its event stream. */
export interface RunView {
  readonly runId: string;
  readonly status: RunStatus;
  readonly lastSeq: number;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
  /** Text streamed since the model last started speaking. */
  readonly draft: string;
  readonly steps: readonly StepView[];
  readonly tools: readonly ToolView[];
  readonly answer: Answer | null;
  /** The plan of an investigation, as soon as triage produced it. */
  readonly plan: readonly Aspect[];
  readonly investigation: Investigation | null;
  readonly failure: { readonly code: FailureCode; readonly message: string } | null;
  readonly budgetExhausted: BudgetKind | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Null while any call of the run has an unknown price. */
  readonly costUsd: number | null;
  readonly modelCalls: number;
}

function closeStep(
  steps: readonly StepView[],
  name: StepName,
  branch: string | null,
  durationMs: number,
): StepView[] {
  let index = -1;
  steps.forEach((step, position) => {
    if (step.name === name && step.branch === branch && step.durationMs === null) {
      index = position;
    }
  });
  return steps.map((step, position) => (position === index ? { ...step, durationMs } : step));
}

export function emptyRun(runId: string): RunView {
  return {
    runId,
    status: "running",
    lastSeq: 0,
    startedAt: null,
    endedAt: null,
    draft: "",
    steps: [],
    tools: [],
    answer: null,
    plan: [],
    investigation: null,
    failure: null,
    budgetExhausted: null,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    modelCalls: 0,
  };
}

/** The most recent step still in progress, if any. */
export function currentStep(run: RunView): StepName | null {
  if (run.status !== "running") {
    return null;
  }
  return [...run.steps].reverse().find((step) => step.durationMs === null)?.name ?? null;
}

/** Branch names in order of first appearance; the main line (null) comes first. */
export function branchesOf(run: RunView): (string | null)[] {
  const seen: (string | null)[] = [null];
  for (const item of [...run.steps, ...run.tools]) {
    if (!seen.includes(item.branch)) {
      seen.push(item.branch);
    }
  }
  return seen;
}

/**
 * Applies one event. Pure and idempotent: an event already seen (a replay
 * after a reconnect) changes nothing.
 */
export function reduceRun(run: RunView, event: RunEvent): RunView {
  if (event.seq <= run.lastSeq) {
    return run;
  }
  const next = { ...run, lastSeq: event.seq };
  const branch = event.branch ?? null;
  switch (event.type) {
    case "run.started":
      return { ...next, startedAt: event.ts };
    case "step.started":
      return {
        ...next,
        // A new model turn replaces what the previous one said before calling tools.
        draft: event.step === "agent" && branch === null ? "" : next.draft,
        steps: [...next.steps, { name: event.step, startedAt: event.ts, durationMs: null, branch }],
      };
    case "step.finished":
      return {
        ...next,
        // Branches interleave: close the latest open step of this name and branch.
        steps: closeStep(next.steps, event.step, branch, event.durationMs),
      };
    case "tool.called":
      return {
        ...next,
        tools: [
          ...next.tools,
          {
            callId: event.callId,
            branch,
            tool: event.tool,
            input: event.input,
            evidenceId: null,
            ok: null,
            result: null,
            durationMs: null,
          },
        ],
      };
    case "tool.result":
      return {
        ...next,
        tools: next.tools.map((tool) =>
          tool.callId === event.callId
            ? {
                ...tool,
                evidenceId: event.evidenceId,
                ok: event.ok,
                result: event.result,
                durationMs: event.durationMs,
              }
            : tool,
        ),
      };
    case "message.delta":
      return { ...next, draft: next.draft + event.text };
    case "message.completed":
      return { ...next, answer: event.answer };
    case "plan.created":
      return { ...next, plan: event.plan };
    case "investigation.completed":
      return { ...next, investigation: event.investigation, plan: event.investigation.plan };
    case "usage":
      return {
        ...next,
        modelCalls: next.modelCalls + 1,
        inputTokens: next.inputTokens + event.usage.inputTokens,
        outputTokens: next.outputTokens + event.usage.outputTokens,
        costUsd:
          next.costUsd === null || event.usage.costUsd === null
            ? null
            : next.costUsd + event.usage.costUsd,
      };
    case "run.finished":
      return {
        ...next,
        status: "finished",
        endedAt: event.ts,
        budgetExhausted: event.budgetExhausted,
      };
    case "run.failed":
      return {
        ...next,
        status: "failed",
        endedAt: event.ts,
        failure: { code: event.code, message: event.message },
      };
    case "run.cancelled":
      return { ...next, status: "cancelled", endedAt: event.ts };
  }
}
