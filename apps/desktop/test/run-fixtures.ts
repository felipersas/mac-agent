import type { Answer, RunEvent, RunEventBody } from "@mac-agent/shared";

export const ANSWER: Answer = {
  text: "**rustc** averaged 133% of one core [ev_1] and peaked at 400% [ev_2].",
  citations: [
    { evidenceId: "ev_1", known: true },
    { evidenceId: "ev_2", known: true },
  ],
  uncitedNumbers: [],
  charts: [],
};

const usage = (inputTokens: number, costUsd: number | null) => ({
  type: "usage" as const,
  modelCallId: `call_${inputTokens}`,
  usage: {
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    inputTokens,
    outputTokens: 20,
    costUsd,
  },
});

/** Bodies of a run that calls two tools and answers, as the sidecar emits them. */
export const RUN_BODIES: RunEventBody[] = [
  { type: "run.started", input: "Why was my Mac slow yesterday at 3pm?" },
  { type: "step.started", step: "prepare" },
  { type: "step.finished", step: "prepare", durationMs: 1 },
  { type: "step.started", step: "agent" },
  { type: "message.delta", text: "Let me check." },
  usage(100, 0.001),
  { type: "step.finished", step: "agent", durationMs: 900 },
  { type: "step.started", step: "tools" },
  {
    type: "tool.called",
    callId: "c1",
    tool: "top_consumers",
    input: { range: "yesterday 15:00-16:00", metric: "cpu" },
  },
  {
    type: "tool.result",
    callId: "c1",
    tool: "top_consumers",
    evidenceId: "ev_1",
    ok: true,
    result: { ok: true, data: { entries: [{ name: "rustc", average: 133.3 }] } },
    durationMs: 4,
  },
  { type: "tool.called", callId: "c2", tool: "process_history", input: { application: "rustc" } },
  {
    type: "tool.result",
    callId: "c2",
    tool: "process_history",
    evidenceId: "ev_2",
    ok: false,
    result: { ok: false, error: { code: "no_data", message: "asleep" } },
    durationMs: 2,
  },
  { type: "step.finished", step: "tools", durationMs: 7 },
  { type: "step.started", step: "agent" },
  { type: "message.delta", text: "**rustc** averaged " },
  { type: "message.delta", text: "133% of one core [ev_1]" },
  usage(300, 0.003),
  { type: "step.finished", step: "agent", durationMs: 1200 },
  { type: "step.started", step: "finalize" },
  { type: "message.completed", answer: ANSWER },
  { type: "step.finished", step: "finalize", durationMs: 1 },
  { type: "run.finished", budgetExhausted: null },
];

export function runEvents(
  runId: string,
  bodies: (RunEventBody & { branch?: string })[] = RUN_BODIES,
): RunEvent[] {
  return bodies.map(
    (body, index) => ({ ...body, runId, seq: index + 1, ts: 1000 + index * 100 }) as RunEvent,
  );
}

const INVESTIGATION = {
  focus: "Slowness yesterday around 15:00",
  plan: [
    { id: "cpu" as const, brief: "Find what used the CPU" },
    { id: "memory" as const, brief: "Check memory" },
  ],
  aspectStatus: { cpu: "done" as const, memory: "failed" as const },
  findings: [
    {
      aspect: "cpu" as const,
      claim: "rustc averaged 133% of a core.",
      evidenceIds: ["ev_1"],
      subject: "rustc",
    },
  ],
  conclusion: {
    cause: "rustc",
    confidence: "high" as const,
    summary: "rustc pinned four cores from 15:00 to 15:20 [ev_1].",
    ruledOut: [{ subject: "Google Chrome", reason: "Steady before and during the slowdown." }],
    unknowns: ["The memory aspect could not be examined."],
    recommendations: [
      {
        title: "Limit build parallelism",
        why: "The build used every core.",
        expectedEffect: "The Mac stays responsive.",
        risk: "none" as const,
      },
    ],
  },
  rounds: 1,
};

/** An investigation with two parallel branches, one of which fails. */
export const INVESTIGATION_BODIES: (RunEventBody & { branch?: string })[] = [
  { type: "run.started", input: "Why was my Mac slow yesterday at 3pm?" },
  { type: "step.started", step: "triage" },
  { type: "plan.created", focus: INVESTIGATION.focus, plan: INVESTIGATION.plan },
  { type: "step.finished", step: "triage", durationMs: 800 },
  { type: "step.started", step: "investigate", branch: "cpu" },
  { type: "step.started", step: "investigate", branch: "memory" },
  { type: "step.started", step: "agent", branch: "cpu" },
  { type: "step.started", step: "agent", branch: "memory" },
  { type: "step.finished", step: "agent", durationMs: 500, branch: "cpu" },
  { type: "step.started", step: "tools", branch: "cpu" },
  {
    type: "tool.called",
    callId: "c1",
    tool: "top_consumers",
    input: { metric: "cpu" },
    branch: "cpu",
  },
  {
    type: "tool.result",
    callId: "c1",
    tool: "top_consumers",
    evidenceId: "ev_1",
    ok: true,
    result: { ok: true, data: { entries: [] } },
    durationMs: 3,
    branch: "cpu",
  },
  { type: "step.finished", step: "tools", durationMs: 4, branch: "cpu" },
  { type: "step.finished", step: "investigate", durationMs: 900, branch: "memory" },
  { type: "step.finished", step: "investigate", durationMs: 1200, branch: "cpu" },
  { type: "step.started", step: "synthesize" },
  { type: "step.finished", step: "synthesize", durationMs: 700 },
  { type: "step.started", step: "finalize" },
  { type: "investigation.completed", investigation: INVESTIGATION },
  {
    type: "message.completed",
    answer: {
      text: INVESTIGATION.conclusion.summary,
      citations: [{ evidenceId: "ev_1", known: true }],
      uncitedNumbers: [],
      charts: [],
    },
  },
  { type: "step.finished", step: "finalize", durationMs: 1 },
  { type: "run.finished", budgetExhausted: null },
];

export const INVESTIGATION_RESULT = INVESTIGATION;
