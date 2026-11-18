import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { GraphNode } from "@langchain/langgraph";
import { isAbortError } from "../../../domain/errors.ts";
import { callModel, totalTokens } from "../../../llm/call-model.ts";
import { pendingToolCalls } from "../../../llm/messages.ts";
import { investigatorPrompt } from "../../../prompts/investigation/v1.ts";
import type { RunContext } from "../../runtime/context.ts";
import { runToolCalls, toModelTools } from "../../runtime/tool-calls.ts";
import { ASPECT_TOOLS, LIMITS } from "../aspects.ts";
import { type InvestigationGraphDeps, promptContext } from "../deps.ts";
import { REPORT_TOOL, reportSchema } from "../schemas.ts";
import type { WorkerState } from "./state.ts";

type WorkerNode = GraphNode<typeof WorkerState, RunContext>;

/**
 * The worker's model turn, on the fast model. It offers the aspect's tools
 * and `report_findings`; once turns or tool calls run out, only reporting is
 * offered. A provider failure marks the branch as failed instead of failing
 * the whole investigation.
 */
export function createThinkNode(deps: InvestigationGraphDeps): WorkerNode {
  const byName = new Map(deps.tools.map((tool) => [tool.name, tool]));
  return async (state, config) => {
    const mustReport =
      state.turns >= LIMITS.workerTurns - 1 || state.toolCalls >= LIMITS.workerToolCalls;
    const offered = mustReport
      ? []
      : toModelTools(ASPECT_TOOLS[state.aspect.id].flatMap((name) => byName.get(name) ?? []));
    const system = new SystemMessage(
      investigatorPrompt(state.aspect, promptContext(deps)) +
        (mustReport ? "\n\nYou have no tool calls left: call report_findings now." : ""),
    );
    const opening =
      state.messages.length === 0
        ? [new HumanMessage(`The owner asked: ${state.ask}\n\nYour task: ${state.aspect.brief}`)]
        : [];
    try {
      const { message, usage } = await callModel(
        deps.models.get("fast"),
        [system, ...state.messages, ...opening],
        config,
        [...offered, REPORT_TOOL],
      );
      return {
        messages: [...opening, message],
        turns: state.turns + 1,
        used: { modelCalls: 1, toolCalls: 0, tokens: totalTokens(usage) },
      };
    } catch (error) {
      if (config.signal?.aborted === true || isAbortError(error)) {
        throw error;
      }
      return { failed: true };
    }
  };
}

/** Runs the worker's tool calls, limited to its aspect's tools and its budget. */
export function createActNode(deps: InvestigationGraphDeps): WorkerNode {
  const byName = new Map(deps.tools.map((tool) => [tool.name, tool]));
  return (state, config) => {
    const allowed = new Map(
      ASPECT_TOOLS[state.aspect.id].flatMap((name) => {
        const tool = byName.get(name);
        return tool === undefined ? [] : [[name, tool] as const];
      }),
    );
    const results = runToolCalls(
      pendingToolCalls(state.messages),
      allowed,
      { remaining: LIMITS.workerToolCalls - state.toolCalls },
      deps.clock,
      config,
    );
    return {
      messages: results.messages,
      evidence: [...state.evidence, ...results.evidence],
      toolCalls: state.toolCalls + results.executed,
      used: { modelCalls: 0, toolCalls: results.executed, tokens: 0 },
    };
  };
}

/**
 * Ends the worker: its findings and status flow into the investigation. A
 * finding is kept only if it cites evidence this worker produced, so nothing
 * unsupported reaches the synthesis.
 */
export const report: WorkerNode = (state) => {
  if (state.failed) {
    return { aspectStatus: { [state.aspect.id]: "failed" as const } };
  }
  const last = state.messages.at(-1);
  const call =
    last !== undefined && AIMessage.isInstance(last)
      ? last.tool_calls?.find((candidate) => candidate.name === REPORT_TOOL.name)
      : undefined;
  const parsed = reportSchema.safeParse(call?.args);
  const produced = new Set(state.evidence);
  const findings = (parsed.success ? parsed.data.findings : []).flatMap((finding) => {
    const evidenceIds = finding.evidenceIds.filter((id) => produced.has(id));
    return evidenceIds.length === 0
      ? []
      : [{ aspect: state.aspect.id, claim: finding.claim, evidenceIds, subject: finding.subject }];
  });
  return { findings, aspectStatus: { [state.aspect.id]: "done" as const } };
};
