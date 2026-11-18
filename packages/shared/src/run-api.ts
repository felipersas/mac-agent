import { z } from "zod";

/**
 * Run API between the UI and the agent sidecar: REST bodies and the event
 * stream of a run. Later graphs (investigations, approvals) add event types
 * here; they never replace this vocabulary.
 */

// ---- Charts ---------------------------------------------------------------

export const chartMetricSchema = z.enum([
  "cpu",
  "memory",
  "energy",
  "memoryPressure",
  "battery",
  "thermal",
  "diskFree",
]);
export type ChartMetric = z.infer<typeof chartMetricSchema>;

/**
 * What to draw, never the values: the UI fetches the series from the Rust
 * core, so a chart in an answer is always recorded data.
 */
export const chartSpecSchema = z.object({
  id: z.string(),
  title: z.string().min(1).max(120),
  metric: chartMetricSchema,
  /** An application name, or null for the whole system. */
  application: z.string().nullable(),
  fromMs: z.number().int().positive(),
  toMs: z.number().int().positive(),
});
export type ChartSpec = z.infer<typeof chartSpecSchema>;

// ---- Evidence and answers ----------------------------------------------------

export const citationSchema = z.object({
  /** Evidence id as written by the model, e.g. `ev_3`. */
  evidenceId: z.string(),
  /** False when the answer cites an id no tool result of this run has. */
  known: z.boolean(),
});

export const answerSchema = z.object({
  /** Markdown with placeholders restored; citations stay as `[ev_N]`. */
  text: z.string(),
  citations: z.array(citationSchema),
  /** Numeric claims without a citation, as written in the answer. */
  uncitedNumbers: z.array(z.string()),
  charts: z.array(chartSpecSchema),
});
export type Answer = z.infer<typeof answerSchema>;

export const usageSchema = z.object({
  provider: z.string(),
  model: z.string(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  /** Estimated USD; null when the model has no known price (e.g. local). */
  costUsd: z.number().nonnegative().nullable(),
});
export type Usage = z.infer<typeof usageSchema>;

export const budgetKindSchema = z.enum(["modelCalls", "toolCalls", "tokens"]);
export type BudgetKind = z.infer<typeof budgetKindSchema>;

export const failureCodeSchema = z.enum([
  "unconfigured",
  "auth",
  "rateLimited",
  "network",
  "provider",
  "internal",
]);
export type FailureCode = z.infer<typeof failureCodeSchema>;

// ---- Investigations ----------------------------------------------------------

/** What an investigation can look into; each runs as its own parallel branch. */
export const aspectIdSchema = z.enum(["cpu", "memory", "energy", "disk", "startup"]);
export type AspectId = z.infer<typeof aspectIdSchema>;

export const aspectSchema = z.object({
  id: aspectIdSchema,
  /** What this branch should find out, written by triage. */
  brief: z.string().min(1).max(400),
});
export type Aspect = z.infer<typeof aspectSchema>;

export const findingSchema = z.object({
  aspect: aspectIdSchema,
  /** One factual statement about the machine. */
  claim: z.string().min(1).max(400),
  /** Tool results that support it; a finding without any is discarded. */
  evidenceIds: z.array(z.string()).min(1),
  /** The application or thing it is about, when there is one. */
  subject: z.string().max(120).nullable(),
});
export type Finding = z.infer<typeof findingSchema>;

export const recommendationSchema = z.object({
  title: z.string().min(1).max(120),
  why: z.string().min(1).max(400),
  expectedEffect: z.string().min(1).max(300),
  risk: z.enum(["none", "low", "medium"]),
});
export type Recommendation = z.infer<typeof recommendationSchema>;

export const conclusionSchema = z.object({
  /** The most likely cause, or null when the evidence does not support one. */
  cause: z.string().max(200).nullable(),
  confidence: z.enum(["low", "medium", "high"]),
  /** Markdown for the user, with `[ev_N]` citations. */
  summary: z.string().min(1),
  /** Things that looked suspicious and were ruled out, with the reason. */
  ruledOut: z.array(z.object({ subject: z.string(), reason: z.string() })),
  /** What could not be determined. */
  unknowns: z.array(z.string()),
  /** Advice only: nothing here is ever executed. */
  recommendations: z.array(recommendationSchema),
});
export type Conclusion = z.infer<typeof conclusionSchema>;

export const aspectStatusSchema = z.enum(["done", "failed"]);
export type AspectStatus = z.infer<typeof aspectStatusSchema>;

/** A finished investigation, as stored and shown again later. */
export const investigationSchema = z.object({
  focus: z.string(),
  plan: z.array(aspectSchema),
  aspectStatus: z.record(z.string(), aspectStatusSchema),
  findings: z.array(findingSchema),
  conclusion: conclusionSchema,
  rounds: z.number().int().positive(),
});
export type Investigation = z.infer<typeof investigationSchema>;

export const runModeSchema = z.enum(["chat", "investigate"]);
export type RunMode = z.infer<typeof runModeSchema>;

// ---- Events ---------------------------------------------------------------

const stepSchema = z.enum([
  "prepare",
  "agent",
  "tools",
  "finalize",
  "triage",
  "investigate",
  "synthesize",
]);
export type StepName = z.infer<typeof stepSchema>;

const eventBodySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("run.started"), input: z.string() }),
  z.object({ type: z.literal("step.started"), step: stepSchema }),
  z.object({ type: z.literal("step.finished"), step: stepSchema, durationMs: z.number() }),
  z.object({
    type: z.literal("tool.called"),
    callId: z.string(),
    tool: z.string(),
    input: z.unknown(),
  }),
  z.object({
    type: z.literal("tool.result"),
    callId: z.string(),
    tool: z.string(),
    evidenceId: z.string(),
    ok: z.boolean(),
    /** The result as the user may see it (placeholders restored). */
    result: z.unknown(),
    durationMs: z.number(),
  }),
  z.object({ type: z.literal("message.delta"), text: z.string() }),
  z.object({ type: z.literal("plan.created"), focus: z.string(), plan: z.array(aspectSchema) }),
  z.object({ type: z.literal("investigation.completed"), investigation: investigationSchema }),
  z.object({ type: z.literal("message.completed"), answer: answerSchema }),
  z.object({ type: z.literal("usage"), modelCallId: z.string(), usage: usageSchema }),
  z.object({
    type: z.literal("run.finished"),
    /** Set when a budget cut the run short; the answer is then partial. */
    budgetExhausted: budgetKindSchema.nullable(),
  }),
  z.object({ type: z.literal("run.failed"), code: failureCodeSchema, message: z.string() }),
  z.object({ type: z.literal("run.cancelled") }),
]);
export type RunEventBody = z.infer<typeof eventBodySchema>;

const envelopeSchema = z.object({
  runId: z.string(),
  /** Position in the run's stream, starting at 1; also the SSE event id. */
  seq: z.number().int().positive(),
  ts: z.number(),
  /** The parallel branch (an aspect) the event belongs to, when there is one. */
  branch: z.string().optional(),
});

export const runEventSchema = z.intersection(envelopeSchema, eventBodySchema);
export type RunEvent = z.infer<typeof runEventSchema>;

export const TERMINAL_EVENTS = ["run.finished", "run.failed", "run.cancelled"] as const;

export function isTerminalEvent(event: Pick<RunEvent, "type">): boolean {
  return (TERMINAL_EVENTS as readonly string[]).includes(event.type);
}

// ---- REST -----------------------------------------------------------------

export const threadSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Thread = z.infer<typeof threadSchema>;

export const createThreadRequestSchema = z.object({ title: z.string().max(200).optional() });
export const updateThreadRequestSchema = z.object({ title: z.string().min(1).max(200) });

export const runStatusSchema = z.enum(["running", "finished", "failed", "cancelled"]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const startRunRequestSchema = z.object({
  input: z.string().min(1).max(8000),
  /** `investigate` runs the multi-branch investigation instead of a chat answer. */
  mode: runModeSchema.default("chat"),
});
export const startRunResponseSchema = z.object({ runId: z.string() });

export const runTotalsSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().nullable(),
  modelCalls: z.number().int().nonnegative(),
});
export type RunTotals = z.infer<typeof runTotalsSchema>;

export const runSummarySchema = z.object({
  id: z.string(),
  threadId: z.string(),
  input: z.string(),
  mode: runModeSchema,
  status: runStatusSchema,
  startedAt: z.number(),
  finishedAt: z.number().nullable(),
  totals: runTotalsSchema,
});
export type RunSummary = z.infer<typeof runSummarySchema>;

/** One request to the model, exactly as it was sent (already redacted). */
export const modelCallSchema = z.object({
  id: z.string(),
  ts: z.number(),
  provider: z.string(),
  model: z.string(),
  payload: z.unknown(),
  usage: usageSchema.nullable(),
});
export type ModelCall = z.infer<typeof modelCallSchema>;

/** One exchange of a conversation: what was asked and how the run ended. */
export const exchangeSchema = z.object({
  run: runSummarySchema,
  answer: answerSchema.nullable(),
  failure: z.object({ code: failureCodeSchema, message: z.string() }).nullable(),
  budgetExhausted: budgetKindSchema.nullable(),
  /** Set when the run was an investigation. */
  investigation: investigationSchema.nullable(),
});
export type Exchange = z.infer<typeof exchangeSchema>;

export const runDetailSchema = runSummarySchema.extend({
  modelCalls: z.array(modelCallSchema),
});
export type RunDetail = z.infer<typeof runDetailSchema>;

export const usageReportSchema = z.object({
  total: runTotalsSchema,
  byDay: z.array(runTotalsSchema.extend({ day: z.string() })),
  byThread: z.array(runTotalsSchema.extend({ threadId: z.string() })),
});
export type UsageReport = z.infer<typeof usageReportSchema>;

// ---- Providers --------------------------------------------------------------

export const providerIdSchema = z.enum(["anthropic", "openai", "openai-compatible", "ollama"]);
export type ProviderId = z.infer<typeof providerIdSchema>;

export const modelRoleSchema = z.enum(["fast", "reasoning"]);
export type ModelRole = z.infer<typeof modelRoleSchema>;

/** Non-secret provider settings. Keys never appear here. */
export const providerSettingsSchema = z.object({
  provider: providerIdSchema,
  /** Required for `openai-compatible`; optional override for `ollama`. */
  baseUrl: z.string().url().nullable(),
  models: z.object({ fast: z.string().min(1), reasoning: z.string().min(1) }),
});
export type ProviderSettings = z.infer<typeof providerSettingsSchema>;

export const providerStatusSchema = z.object({
  settings: providerSettingsSchema.nullable(),
  /** Whether the sidecar currently holds what it needs to call the provider. */
  usable: z.boolean(),
  reason: z.string().nullable(),
});
export type ProviderStatus = z.infer<typeof providerStatusSchema>;

export const providerTestResultSchema = z.object({
  ok: z.boolean(),
  /** Whether the model answered a tool call; false models cannot run the agent well. */
  toolCalls: z.boolean().nullable(),
  message: z.string(),
});
export type ProviderTestResult = z.infer<typeof providerTestResultSchema>;

/** Providers that keep everything on this machine. */
export function isLocalProvider(provider: ProviderId): boolean {
  return provider === "ollama";
}

export const PROVIDER_DEFAULTS: Record<
  ProviderId,
  { label: string; baseUrl: string | null; models: { fast: string; reasoning: string } }
> = {
  anthropic: {
    label: "Anthropic",
    baseUrl: null,
    models: { fast: "claude-haiku-5-5", reasoning: "claude-sonnet-5-5" },
  },
  openai: {
    label: "OpenAI",
    baseUrl: null,
    models: { fast: "gpt-5-mini", reasoning: "gpt-5" },
  },
  "openai-compatible": {
    label: "OpenAI-compatible endpoint",
    baseUrl: null,
    models: { fast: "", reasoning: "" },
  },
  ollama: {
    label: "Ollama (local)",
    baseUrl: "http://127.0.0.1:11434",
    models: { fast: "qwen3:8b", reasoning: "qwen3:14b" },
  },
};
