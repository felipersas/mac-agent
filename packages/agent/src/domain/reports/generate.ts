import { randomUUID } from "node:crypto";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { Report, RunTotals } from "@mac-agent/shared";
import type { AnomalyStorePort, ClockPort, MetricsPort, ModelPort } from "../../ports/index.ts";
import { factTable, reportPrompt } from "../../prompts/report/v1.ts";
import { AgentError } from "../errors.ts";
import type { TimeRange } from "../metrics.ts";
import { estimateCost } from "../pricing.ts";
import { formatLocal } from "../time-range.ts";
import { collectFacts, reportCharts } from "./facts.ts";
import {
  checkNarrative,
  isClean,
  renderNarrative,
  stripOffending,
  templateNarrative,
} from "./narrative.ts";

export interface ReportDeps {
  readonly metrics: MetricsPort;
  readonly anomalies: Pick<AnomalyStorePort, "list">;
  readonly models: ModelPort;
  readonly clock: ClockPort;
}

const NO_USAGE: RunTotals = { inputTokens: 0, outputTokens: 0, costUsd: null, modelCalls: 0 };

function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return Array.isArray(content)
    ? content.map((block) => (typeof block?.text === "string" ? block.text : "")).join("")
    : "";
}

/**
 * Builds a report as a pipeline, not an agent loop: facts (code) -> narrative
 * with placeholders (model) -> validation (code) -> rendering (code). Without
 * a usable model the narrative comes from a template.
 */
export async function generateReport(
  deps: ReportDeps,
  range: TimeRange,
  kind: Report["kind"],
  signal?: AbortSignal,
): Promise<Report> {
  const timeZone = deps.clock.timeZone();
  const id = `report_${randomUUID()}`;
  const anomalies = deps.anomalies
    .list({ since: range.fromMs, includeDismissed: true })
    .filter((anomaly) => anomaly.startedAt < range.toMs);
  const facts = collectFacts(deps.metrics, range, anomalies);
  const period = `${formatLocal(range.fromMs, timeZone)} to ${formatLocal(range.toMs, timeZone)}`;

  let draft = templateNarrative(facts);
  let writtenByModel = false;
  let usage = NO_USAGE;
  let resolved: ReturnType<ModelPort["get"]> | null = null;
  try {
    resolved = deps.models.get("reasoning");
  } catch (error) {
    if (!(error instanceof AgentError) || error.code !== "unconfigured") {
      throw error;
    }
  }

  if (resolved !== null && facts.length > 0) {
    const system = new SystemMessage(reportPrompt(period));
    const table = new HumanMessage(`Facts:\n${factTable(facts)}`);
    let messages = [system, table];
    // One draft and, if it breaks the rule, one corrected draft.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reply = await resolved.model.invoke(messages, signal ? { signal } : {});
      const tokens = reply.usage_metadata as
        | { input_tokens?: number; output_tokens?: number }
        | undefined;
      const [input, output] = [tokens?.input_tokens ?? 0, tokens?.output_tokens ?? 0];
      const cost = estimateCost(resolved.name, input, output);
      usage = {
        inputTokens: usage.inputTokens + input,
        outputTokens: usage.outputTokens + output,
        modelCalls: usage.modelCalls + 1,
        costUsd: cost === null ? usage.costUsd : (usage.costUsd ?? 0) + cost,
      };
      draft = textOf(reply.content).trim();
      writtenByModel = true;
      const problems = checkNarrative(draft, facts);
      if (isClean(problems)) {
        break;
      }
      messages = [
        system,
        table,
        new HumanMessage(
          "Your draft broke the rule. " +
            (problems.rawNumbers.length > 0
              ? `These sentences contain a figure written directly: ${JSON.stringify(problems.rawNumbers)}. `
              : "") +
            (problems.unknownFacts.length > 0
              ? `These placeholders are not in the table: ${problems.unknownFacts.join(", ")}. `
              : "") +
            "Rewrite the whole narrative using only placeholders from the table for every figure.",
        ),
      ];
    }
    // Whatever still breaks the rule is removed rather than shown.
    draft = stripOffending(draft, facts);
    if (draft === "") {
      draft = templateNarrative(facts);
      writtenByModel = false;
    }
  }

  return {
    id,
    title: `${kind === "weekly" ? "Weekly report" : "Report"}: ${period}`,
    createdAt: deps.clock.now(),
    fromMs: range.fromMs,
    toMs: range.toMs,
    kind,
    facts,
    charts: reportCharts(facts, range, id),
    narrative: renderNarrative(draft, facts),
    writtenByModel,
    usage,
  };
}
