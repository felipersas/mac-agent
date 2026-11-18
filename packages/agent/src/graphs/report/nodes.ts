import { randomUUID } from "node:crypto";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { GraphNode } from "@langchain/langgraph";
import { AgentError } from "../../domain/errors.ts";
import { estimateCost } from "../../domain/pricing.ts";
import { collectFacts, reportCharts } from "../../domain/reports/facts.ts";
import {
  checkNarrative,
  isClean,
  renderNarrative,
  stripOffending,
  templateNarrative,
} from "../../domain/reports/narrative.ts";
import { formatLocal } from "../../domain/time-range.ts";
import { callModel } from "../../llm/call-model.ts";
import { textOf } from "../../llm/messages.ts";
import type { AnomalyStorePort, ClockPort, MetricsPort, ModelPort } from "../../ports/index.ts";
import { factTable, reportPrompt } from "../../prompts/report/v1.ts";
import type { ReportState, ReportStateType } from "./state.ts";

export interface ReportGraphDeps {
  readonly metrics: MetricsPort;
  readonly anomalies: Pick<AnomalyStorePort, "list">;
  readonly models: ModelPort;
  readonly clock: ClockPort;
}

type ReportNode = GraphNode<typeof ReportState>;

const period = (state: ReportStateType, clock: ClockPort) =>
  `${formatLocal(state.range.fromMs, clock.timeZone())} to ${formatLocal(state.range.toMs, clock.timeZone())}`;

/** Computes the facts of the period. No model is involved. */
export function createCollectNode(deps: ReportGraphDeps): ReportNode {
  return (state) => {
    const anomalies = deps.anomalies
      .list({ since: state.range.fromMs, includeDismissed: true })
      .filter((anomaly) => anomaly.startedAt < state.range.toMs);
    return { facts: collectFacts(deps.metrics, state.range, anomalies) };
  };
}

/**
 * Writes the narrative. The model sees fact ids and directions, never values,
 * and must use `{{fact:id}}` placeholders. On a second pass it is shown what
 * was wrong with its draft. Without a usable model, a template is used.
 */
export function createWriteNode(deps: ReportGraphDeps): ReportNode {
  return async (state, config) => {
    let resolved: ReturnType<ModelPort["get"]>;
    try {
      resolved = deps.models.get("reasoning");
    } catch (error) {
      if (error instanceof AgentError && error.code === "unconfigured") {
        return { draft: templateNarrative(state.facts), writtenByModel: false };
      }
      throw error;
    }
    const correction =
      state.problems === null
        ? []
        : [
            new HumanMessage(
              "Your draft broke the rule. " +
                (state.problems.rawNumbers.length > 0
                  ? `These sentences contain a figure written directly: ${JSON.stringify(state.problems.rawNumbers)}. `
                  : "") +
                (state.problems.unknownFacts.length > 0
                  ? `These placeholders are not in the table: ${state.problems.unknownFacts.join(", ")}. `
                  : "") +
                "Rewrite the whole narrative using only placeholders from the table for every figure.",
            ),
          ];
    const { message, usage } = await callModel(
      resolved,
      [
        new SystemMessage(reportPrompt(period(state, deps.clock))),
        new HumanMessage(`Facts:\n${factTable(state.facts)}`),
        ...correction,
      ],
      config,
    );
    return {
      draft: textOf(message.content).trim(),
      writtenByModel: true,
      attempts: state.attempts + 1,
      usage: {
        ...usage,
        modelCalls: 1,
        costUsd: estimateCost(resolved.name, usage.inputTokens, usage.outputTokens),
      },
    };
  };
}

/** Checks the draft: no figure outside a placeholder, no placeholder for an unknown fact. */
export const validate: ReportNode = (state) => {
  const problems = checkNarrative(state.draft, state.facts);
  return { problems: isClean(problems) ? null : problems };
};

/**
 * Produces the report. Whatever still breaks the rule after the correction is
 * removed rather than shown; then every placeholder becomes its real value.
 */
export function createRenderNode(deps: ReportGraphDeps): ReportNode {
  return (state) => {
    const id = `report_${randomUUID()}`;
    let draft = state.problems === null ? state.draft : stripOffending(state.draft, state.facts);
    let writtenByModel = state.writtenByModel;
    if (draft === "") {
      draft = templateNarrative(state.facts);
      writtenByModel = false;
    }
    return {
      report: {
        id,
        title: `${state.kind === "weekly" ? "Weekly report" : "Report"}: ${period(state, deps.clock)}`,
        createdAt: deps.clock.now(),
        fromMs: state.range.fromMs,
        toMs: state.range.toMs,
        kind: state.kind,
        facts: state.facts,
        charts: reportCharts(state.facts, state.range, id),
        narrative: renderNarrative(draft, state.facts),
        writtenByModel,
        usage: state.usage,
      },
    };
  };
}
