import type {
  Answer,
  BudgetKind,
  FailureCode,
  RunEvent,
  RunStatus,
  StepName,
} from "@mac-agent/shared";

/** One step of a run, as the trace panel shows it. */
export interface StepView {
  readonly name: StepName;
  readonly startedAt: number;
  readonly durationMs: number | null;
}

export interface ToolView {
  readonly callId: string;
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
  readonly failure: { readonly code: FailureCode; readonly message: string } | null;
  readonly budgetExhausted: BudgetKind | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Null while any call of the run has an unknown price. */
  readonly costUsd: number | null;
  readonly modelCalls: number;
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
    failure: null,
    budgetExhausted: null,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    modelCalls: 0,
  };
}

/** The step in progress, if any. */
export function currentStep(run: RunView): StepName | null {
  const last = run.steps.at(-1);
  return run.status === "running" && last !== undefined && last.durationMs === null
    ? last.name
    : null;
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
  switch (event.type) {
    case "run.started":
      return { ...next, startedAt: event.ts };
    case "step.started":
      return {
        ...next,
        // A new model turn replaces what the previous one said before calling tools.
        draft: event.step === "agent" ? "" : next.draft,
        steps: [...next.steps, { name: event.step, startedAt: event.ts, durationMs: null }],
      };
    case "step.finished":
      return {
        ...next,
        steps: next.steps.map((step, index) =>
          index === next.steps.length - 1 ? { ...step, durationMs: event.durationMs } : step,
        ),
      };
    case "tool.called":
      return {
        ...next,
        tools: [
          ...next.tools,
          {
            callId: event.callId,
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
