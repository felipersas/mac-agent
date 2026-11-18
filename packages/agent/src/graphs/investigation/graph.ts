import {
  AIMessage,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { Annotation, END, MessagesAnnotation, Send, START, StateGraph } from "@langchain/langgraph";
import {
  type Answer,
  type Aspect,
  type AspectId,
  type AspectStatus,
  aspectIdSchema,
  aspectSchema,
  type Conclusion,
  conclusionSchema,
  type Finding,
  type Investigation,
  type ModelRole,
  type StepName,
} from "@mac-agent/shared";
import { z } from "zod";
import { type BudgetUsed, NO_USAGE } from "../../domain/budget.ts";
import { buildAnswer } from "../../domain/citations.ts";
import { AgentError } from "../../domain/errors.ts";
import { estimateCost } from "../../domain/pricing.ts";
import { wrapMachineData } from "../../domain/redaction.ts";
import { DAY_MS } from "../../domain/resolution.ts";
import { formatLocal } from "../../domain/time-range.ts";
import type { ClockPort, ModelPort, RunStorePort } from "../../ports/index.ts";
import {
  type InvestigationContext,
  investigatorPrompt,
  synthesisPrompt,
  triagePrompt,
} from "../../prompts/investigation/v1.ts";
import { type AgentTool, executeTool, fail, type ToolOutcome } from "../../tools/tool.ts";
import type { RunRuntime } from "../chat/graph.ts";

/** A run's runtime plus evidence ids shared by every parallel branch. */
export interface InvestigationRuntime extends RunRuntime {
  readonly nextEvidenceId: () => string;
  /** How many evidence ids the run has handed out. */
  readonly evidenceCount: () => number;
}

export interface InvestigationGraphDeps {
  readonly models: ModelPort;
  readonly store: Pick<RunStorePort, "recordModelCall" | "recordUsage">;
  readonly clock: ClockPort;
  readonly tools: readonly AgentTool[];
}

/** Tools each aspect's worker may call. */
const ASPECT_TOOLS: Record<AspectId, readonly string[]> = {
  cpu: ["top_consumers", "process_history", "system_history", "compare_windows", "list_anomalies"],
  memory: [
    "top_consumers",
    "process_history",
    "system_history",
    "compare_windows",
    "list_anomalies",
  ],
  energy: ["top_consumers", "battery_thermal_history", "process_history", "list_anomalies"],
  disk: ["disk_usage", "system_history", "list_anomalies"],
  startup: ["login_items", "list_anomalies"],
};

const MAX_ASPECTS = 3;
const MAX_ROUNDS = 2;
/** Model turns a worker gets before it must report. */
const MAX_TURNS = 3;
const MAX_TOOL_CALLS = 4;

const planSchema = z.object({
  focus: z.string().min(1).max(300).describe("One sentence stating what is being investigated"),
  aspects: z.array(aspectSchema).min(1).max(MAX_ASPECTS),
});

const reportSchema = z.object({
  findings: z.array(
    z.object({
      claim: z.string().min(1).max(400).describe("One factual statement with its figures"),
      evidenceIds: z
        .array(z.string())
        .describe("Ids of the tool results that support it, e.g. ev_3"),
      subject: z
        .string()
        .max(120)
        .nullable()
        .describe("The application or thing it is about, or null"),
    }),
  ),
});

const concludeSchema = conclusionSchema.extend({
  followup: aspectSchema
    .nullable()
    .describe("One aspect to examine further before concluding, or null"),
});

const REPORT_TOOL = "report_findings";

function functionTool(name: string, description: string, schema: z.ZodType) {
  return {
    type: "function" as const,
    function: { name, description, parameters: z.toJSONSchema(schema) },
  };
}

const addUsage = (a: BudgetUsed, b: BudgetUsed): BudgetUsed => ({
  modelCalls: a.modelCalls + b.modelCalls,
  toolCalls: a.toolCalls + b.toolCalls,
  tokens: a.tokens + b.tokens,
});

const findingKey = (finding: Finding) =>
  `${finding.aspect}|${finding.claim.toLowerCase().replace(/\s+/g, " ").trim()}`;

/** Appends findings, keeping one of each (parallel branches and rounds may repeat). */
export function mergeFindings(current: readonly Finding[], added: readonly Finding[]): Finding[] {
  const seen = new Set(current.map(findingKey));
  const merged = [...current];
  for (const finding of added) {
    if (!seen.has(findingKey(finding))) {
      seen.add(findingKey(finding));
      merged.push(finding);
    }
  }
  return merged;
}

const replace = <T>(initial: () => T) =>
  Annotation<T>({ reducer: (_previous, next) => next, default: initial });

/** State of one worker: a bounded tool loop that ends in findings. */
const WorkerState = Annotation.Root({
  ...MessagesAnnotation.spec,
  aspect: replace<Aspect>(() => ({ id: "cpu", brief: "" })),
  turns: replace<number>(() => 0),
  toolCalls: replace<number>(() => 0),
  /** Evidence ids this worker produced; findings may cite only these. */
  evidence: replace<string[]>(() => []),
  findings: replace<Finding[]>(() => []),
  used: Annotation<BudgetUsed>({ reducer: addUsage, default: () => NO_USAGE }),
});

export const InvestigationState = Annotation.Root({
  question: replace<string>(() => ""),
  focus: replace<string>(() => ""),
  plan: replace<Aspect[]>(() => []),
  /** Filled by parallel branches: appended and deduplicated. */
  findings: Annotation<Finding[]>({ reducer: mergeFindings, default: () => [] }),
  /** One entry per aspect, merged as branches finish. */
  aspectStatus: Annotation<Record<string, AspectStatus>>({
    reducer: (current, update) => ({ ...current, ...update }),
    default: () => ({}),
  }),
  used: Annotation<BudgetUsed>({ reducer: addUsage, default: () => NO_USAGE }),
  round: replace<number>(() => 0),
  conclusion: replace<Conclusion | null>(() => null),
  followup: replace<Aspect | null>(() => null),
  investigation: replace<Investigation | null>(() => null),
  answer: replace<Answer | null>(() => null),
});

type State = typeof InvestigationState.State;
type Worker = typeof WorkerState.State;

function runtimeOf(config: RunnableConfig): InvestigationRuntime {
  const runtime = config.configurable?.runtime as InvestigationRuntime | undefined;
  if (runtime === undefined) {
    throw new Error("The investigation graph needs config.configurable.runtime.");
  }
  return runtime;
}

function throwIfAborted(config: RunnableConfig): void {
  if (config.signal?.aborted === true) {
    throw new DOMException("The run was cancelled.", "AbortError");
  }
}

/**
 * Investigation as a graph:
 *
 *   triage --Send per aspect--> investigate (xN, parallel) --> synthesize --> finalize
 *                                    ^                             |
 *                                    +------ one follow-up --------+
 *
 * Deterministic code finds the candidates (detected anomalies, tool results);
 * the model plans, interprets and connects them. Each `investigate` branch is
 * a subgraph: a small tool loop on the fast model that must end by reporting
 * findings backed by evidence.
 */
export function createInvestigationGraph(deps: InvestigationGraphDeps) {
  const toolsByName = new Map(deps.tools.map((tool) => [tool.name, tool]));

  const context = (): InvestigationContext => {
    const at = deps.clock.now();
    const timeZone = deps.clock.timeZone();
    return {
      nowLocal: formatLocal(at, timeZone),
      timeZone,
      weekday: new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone }).format(at),
    };
  };

  /** One model call: records the exact payload and the usage, like the chat graph. */
  async function callModel(
    config: RunnableConfig,
    input: {
      role: ModelRole;
      messages: BaseMessage[];
      tools: ReturnType<typeof functionTool>[];
      branch?: string;
    },
  ): Promise<{ reply: AIMessage; tokens: number }> {
    throwIfAborted(config);
    const runtime = runtimeOf(config);
    const resolved = deps.models.get(input.role);
    const model =
      resolved.model.bindTools === undefined
        ? resolved.model
        : resolved.model.bindTools(input.tools);
    const modelCallId = deps.store.recordModelCall({
      runId: runtime.runId,
      provider: resolved.provider,
      model: resolved.name,
      payload: {
        messages: input.messages.map((message) => ({
          role: message.getType(),
          content: message.content,
          ...(AIMessage.isInstance(message) && (message.tool_calls?.length ?? 0) > 0
            ? { toolCalls: message.tool_calls?.map(({ id, name, args }) => ({ id, name, args })) }
            : {}),
        })),
        tools: input.tools.map((tool) => tool.function.name),
      },
    });
    const reply = await model.invoke(
      input.messages,
      config.signal ? { signal: config.signal } : {},
    );
    const tokens = reply.usage_metadata as
      | { input_tokens?: number; output_tokens?: number }
      | undefined;
    const inputTokens = tokens?.input_tokens ?? 0;
    const outputTokens = tokens?.output_tokens ?? 0;
    const usage = {
      provider: resolved.provider,
      model: resolved.name,
      inputTokens,
      outputTokens,
      costUsd: estimateCost(resolved.name, inputTokens, outputTokens),
    };
    deps.store.recordUsage(modelCallId, usage);
    runtime.emit({
      type: "usage",
      modelCallId,
      usage,
      ...(input.branch === undefined ? {} : { branch: input.branch }),
    });
    return { reply, tokens: inputTokens + outputTokens };
  }

  /**
   * Structured output through a tool call: the model must call `name` with
   * arguments matching `schema`. One correction is allowed. (Forcing the tool
   * with `tool_choice` is rejected by current models, so it is asked for.)
   */
  async function structured<T>(
    config: RunnableConfig,
    input: {
      role: ModelRole;
      messages: BaseMessage[];
      name: string;
      description: string;
      schema: z.ZodType<T>;
    },
  ): Promise<{ value: T; used: BudgetUsed }> {
    const tools = [functionTool(input.name, input.description, input.schema)];
    let messages = input.messages;
    let used = NO_USAGE;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { reply, tokens } = await callModel(config, { role: input.role, messages, tools });
      used = addUsage(used, { modelCalls: 1, toolCalls: 0, tokens });
      const call = reply.tool_calls?.find((candidate) => candidate.name === input.name);
      const parsed = input.schema.safeParse(call?.args);
      if (parsed.success) {
        return { value: parsed.data, used };
      }
      const problem =
        call === undefined ? `You did not call ${input.name}.` : z.prettifyError(parsed.error);
      messages = [
        ...input.messages,
        new HumanMessage(`${problem} Call ${input.name} again with valid arguments.`),
      ];
    }
    throw new AgentError("provider", `The model did not return a valid ${input.name}.`);
  }

  const emitStep = async <T>(
    config: RunnableConfig,
    name: StepName,
    branch: string | undefined,
    work: () => Promise<T> | T,
  ): Promise<T> => {
    throwIfAborted(config);
    const { emit } = runtimeOf(config);
    const tag = branch === undefined ? {} : { branch };
    const started = deps.clock.now();
    emit({ type: "step.started", step: name, ...tag });
    const result = await work();
    emit({ type: "step.finished", step: name, durationMs: deps.clock.now() - started, ...tag });
    return result;
  };

  // ---- Worker subgraph -------------------------------------------------------

  const think = (state: Worker, config: RunnableConfig) =>
    emitStep(config, "agent", state.aspect.id, async () => {
      // On the last turn, or out of tool calls, only reporting is possible.
      const mustReport = state.turns >= MAX_TURNS - 1 || state.toolCalls >= MAX_TOOL_CALLS;
      const offered = mustReport
        ? []
        : ASPECT_TOOLS[state.aspect.id].flatMap((name) => {
            const tool = toolsByName.get(name);
            return tool === undefined
              ? []
              : [functionTool(tool.name, tool.description, tool.input)];
          });
      const tools = [
        ...offered,
        functionTool(REPORT_TOOL, "Report what you found and end your examination.", reportSchema),
      ];
      const system = new SystemMessage(
        investigatorPrompt(state.aspect, context()) +
          (mustReport ? "\n\nYou have no tool calls left: call report_findings now." : ""),
      );
      const { reply, tokens } = await callModel(config, {
        role: "fast",
        messages: [system, ...state.messages],
        tools,
        branch: state.aspect.id,
      });
      return {
        messages: [reply],
        turns: state.turns + 1,
        used: { modelCalls: 1, toolCalls: 0, tokens },
      };
    });

  const act = (state: Worker, config: RunnableConfig) =>
    emitStep(config, "tools", state.aspect.id, () => {
      const runtime = runtimeOf(config);
      const branch = state.aspect.id;
      const allowed = ASPECT_TOOLS[branch];
      const last = state.messages.at(-1);
      const calls = last !== undefined && AIMessage.isInstance(last) ? (last.tool_calls ?? []) : [];
      const results: ToolMessage[] = [];
      const evidence = [...state.evidence];
      let toolCalls = state.toolCalls;
      for (const call of calls) {
        throwIfAborted(config);
        const started = deps.clock.now();
        const evidenceId = runtime.nextEvidenceId();
        const callId = call.id ?? evidenceId;
        const input = runtime.redactor.restoreValue(call.args);
        runtime.emit({ type: "tool.called", callId, tool: call.name, input, branch });
        const tool = allowed.includes(call.name) ? toolsByName.get(call.name) : undefined;
        let outcome: ToolOutcome;
        if (toolCalls >= MAX_TOOL_CALLS) {
          outcome = fail("internal", "Not run: this examination has used all its tool calls.");
        } else if (tool === undefined) {
          outcome = fail(
            "invalid_input",
            `The tool "${call.name}" is not available for this aspect.`,
          );
        } else {
          toolCalls += 1;
          outcome = executeTool(tool, input, runtime.toolContext);
        }
        const visible = outcome.ok ? { ok: true, data: outcome.data } : outcome;
        if (outcome.ok) {
          evidence.push(evidenceId);
        }
        runtime.emit({
          type: "tool.result",
          callId,
          tool: call.name,
          evidenceId,
          ok: outcome.ok,
          result: visible,
          durationMs: deps.clock.now() - started,
          branch,
        });
        results.push(
          new ToolMessage({
            tool_call_id: callId,
            name: call.name,
            content: wrapMachineData(
              evidenceId,
              JSON.stringify(runtime.redactor.redactValue(visible)),
            ),
          }),
        );
      }
      return {
        messages: results,
        evidence,
        toolCalls,
        used: { modelCalls: 0, toolCalls: toolCalls - state.toolCalls, tokens: 0 },
      };
    });

  /** Keeps only findings that cite evidence this worker actually produced. */
  const report = (state: Worker) => {
    const last = state.messages.at(-1);
    const call =
      last !== undefined && AIMessage.isInstance(last)
        ? last.tool_calls?.find((candidate) => candidate.name === REPORT_TOOL)
        : undefined;
    const parsed = reportSchema.safeParse(call?.args);
    const produced = new Set(state.evidence);
    const findings = (parsed.success ? parsed.data.findings : []).flatMap((finding) => {
      const evidenceIds = finding.evidenceIds.filter((id) => produced.has(id));
      return evidenceIds.length === 0
        ? []
        : [
            {
              aspect: state.aspect.id,
              claim: finding.claim,
              evidenceIds,
              subject: finding.subject,
            },
          ];
    });
    return { findings };
  };

  const afterThink = (state: Worker): "act" | "report" => {
    const last = state.messages.at(-1);
    const calls = last !== undefined && AIMessage.isInstance(last) ? (last.tool_calls ?? []) : [];
    const reporting = calls.some((call) => call.name === REPORT_TOOL);
    return calls.length > 0 && !reporting && state.turns < MAX_TURNS ? "act" : "report";
  };

  const worker = new StateGraph(WorkerState)
    .addNode("think", think)
    .addNode("act", act)
    .addNode("report", report)
    .addEdge(START, "think")
    .addConditionalEdges("think", afterThink, ["act", "report"])
    .addEdge("act", "think")
    .addEdge("report", END)
    .compile();

  // ---- Investigation graph ------------------------------------------------------

  const triage = (state: State, config: RunnableConfig) =>
    emitStep(config, "triage", undefined, async () => {
      const runtime = runtimeOf(config);
      const timeZone = deps.clock.timeZone();
      // Deterministic candidates first: what the detectors already found.
      const anomalies = (
        runtime.toolContext.anomalies?.list({
          since: deps.clock.now() - 2 * DAY_MS,
          includeDismissed: true,
        }) ?? []
      )
        .slice(0, 12)
        .map((anomaly) => ({
          kind: anomaly.kind,
          subject: anomaly.subject,
          summary: anomaly.summary,
          started: formatLocal(anomaly.startedAt, timeZone),
          ended: anomaly.endedAt === null ? "still active" : formatLocal(anomaly.endedAt, timeZone),
        }));
      const detected = wrapMachineData(
        "detected_anomalies",
        JSON.stringify(runtime.redactor.redactValue(anomalies)),
      );
      const { value, used } = await structured(config, {
        role: "reasoning",
        messages: [
          new SystemMessage(triagePrompt(context())),
          new HumanMessage(
            `${state.question}\n\nAnomalies the app detected in the last two days:\n${detected}`,
          ),
        ],
        name: "plan_investigation",
        description: "Record the focus of the investigation and the aspects to examine.",
        schema: planSchema,
      });
      // One branch per aspect, even if the model listed one twice.
      const plan = value.aspects.filter(
        (aspect, index) => value.aspects.findIndex((other) => other.id === aspect.id) === index,
      );
      runtime.emit({ type: "plan.created", focus: value.focus, plan });
      return { focus: value.focus, plan, used };
    });

  /** One parallel branch. A failure is recorded, never thrown: the others carry on. */
  const investigate = (input: { aspect: Aspect; question: string }, config: RunnableConfig) =>
    emitStep(config, "investigate", input.aspect.id, async () => {
      try {
        const result = await worker.invoke(
          {
            aspect: input.aspect,
            messages: [
              new HumanMessage(
                `The owner asked: ${input.question}\n\nYour task: ${input.aspect.brief}`,
              ),
            ],
          },
          config,
        );
        return {
          findings: result.findings,
          aspectStatus: { [input.aspect.id]: "done" as const },
          used: result.used,
        };
      } catch (error) {
        if (config.signal?.aborted === true) {
          throw error;
        }
        return { aspectStatus: { [input.aspect.id]: "failed" as const } };
      }
    });

  const synthesize = (state: State, config: RunnableConfig) =>
    emitStep(config, "synthesize", undefined, async () => {
      const round = state.round + 1;
      const failed = Object.entries(state.aspectStatus)
        .filter(([, status]) => status === "failed")
        .map(([id]) => id);
      if (state.findings.length === 0) {
        // Nothing to reason from: say so without spending a model call.
        const conclusion: Conclusion = {
          cause: null,
          confidence: "low",
          summary:
            "No cause was found: the examination produced no findings backed by recorded data" +
            (failed.length > 0 ? ` (${failed.join(", ")} could not be examined).` : "."),
          ruledOut: [],
          unknowns: failed.map((id) => `The ${id} aspect could not be examined.`),
          recommendations: [],
        };
        return { conclusion, followup: null, round };
      }
      const findings = state.findings
        .map(
          (finding) =>
            `- [${finding.aspect}] ${finding.claim} (evidence: ${finding.evidenceIds.join(", ")})`,
        )
        .join("\n");
      const { value, used } = await structured(config, {
        role: "reasoning",
        messages: [
          new SystemMessage(synthesisPrompt(context())),
          new HumanMessage(
            `The owner asked: ${state.question}\nFocus: ${state.focus}\n\nFindings:\n${findings}` +
              (failed.length > 0
                ? `\n\nNot examined (the worker failed): ${failed.join(", ")}`
                : "") +
              (round >= MAX_ROUNDS ? "\n\nThis is the final round: set followup to null." : ""),
          ),
        ],
        name: "conclude",
        description: "Record the conclusion of the investigation.",
        schema: concludeSchema,
      });
      const { followup, ...conclusion } = value;
      return { conclusion, followup: round < MAX_ROUNDS ? followup : null, round, used };
    });

  const finalize = (state: State, config: RunnableConfig) =>
    emitStep(config, "finalize", undefined, () => {
      const runtime = runtimeOf(config);
      const restore = runtime.redactor.restore;
      const conclusion = state.conclusion;
      if (conclusion === null) {
        throw new Error("The investigation ended without a conclusion.");
      }
      const investigation: Investigation = {
        focus: restore(state.focus),
        plan: state.plan.map((aspect) => ({ ...aspect, brief: restore(aspect.brief) })),
        aspectStatus: state.aspectStatus,
        findings: state.findings.map((finding) => ({
          ...finding,
          claim: restore(finding.claim),
          subject: finding.subject === null ? null : restore(finding.subject),
        })),
        conclusion: runtime.redactor.restoreValue(conclusion),
        rounds: state.round,
      };
      const answer = buildAnswer(investigation.conclusion.summary, runtime.evidenceCount(), []);
      runtime.emit({ type: "investigation.completed", investigation });
      runtime.emit({ type: "message.completed", answer });
      return { investigation, answer };
    });

  const fanOut = (state: State) =>
    state.plan.length === 0
      ? "synthesize"
      : state.plan.map((aspect) => new Send("investigate", { aspect, question: state.question }));

  const afterSynthesis = (state: State) =>
    state.followup === null
      ? "finalize"
      : [new Send("investigate", { aspect: state.followup, question: state.question })];

  return new StateGraph(InvestigationState)
    .addNode("triage", triage)
    .addNode("investigate", investigate)
    .addNode("synthesize", synthesize)
    .addNode("finalize", finalize)
    .addEdge(START, "triage")
    .addConditionalEdges("triage", fanOut, ["investigate", "synthesize"])
    .addEdge("investigate", "synthesize")
    .addConditionalEdges("synthesize", afterSynthesis, ["investigate", "finalize"])
    .addEdge("finalize", END)
    .compile();
}

export type InvestigationGraph = ReturnType<typeof createInvestigationGraph>;
export { aspectIdSchema };
