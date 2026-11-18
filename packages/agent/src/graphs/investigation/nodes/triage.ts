import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { GraphNode } from "@langchain/langgraph";
import { wrapMachineData } from "../../../domain/redaction.ts";
import { DAY_MS } from "../../../domain/resolution.ts";
import { formatLocal } from "../../../domain/time-range.ts";
import { totalTokens } from "../../../llm/call-model.ts";
import { structuredOutput } from "../../../llm/structured-output.ts";
import { triagePrompt } from "../../../prompts/investigation/v1.ts";
import { contextOf, type RunContext } from "../../runtime/context.ts";
import { emit } from "../../runtime/events.ts";
import { type InvestigationGraphDeps, promptContext } from "../deps.ts";
import { planSchema } from "../schemas.ts";
import type { InvestigationState } from "../state.ts";

const MAX_ANOMALIES = 12;

/**
 * Plans the investigation. Code gathers the candidates first (the anomalies
 * the detectors already found); the model then chooses which aspects are
 * worth examining and briefs a worker for each.
 */
export function createTriageNode(
  deps: InvestigationGraphDeps,
): GraphNode<typeof InvestigationState, RunContext> {
  return async (state, config) => {
    const { redactor, tools } = contextOf(config);
    const timeZone = deps.clock.timeZone();
    const anomalies = (
      tools.anomalies?.list({ since: deps.clock.now() - 2 * DAY_MS, includeDismissed: true }) ?? []
    )
      .slice(0, MAX_ANOMALIES)
      .map((anomaly) => ({
        kind: anomaly.kind,
        subject: anomaly.subject,
        summary: anomaly.summary,
        started: formatLocal(anomaly.startedAt, timeZone),
        ended: anomaly.endedAt === null ? "still active" : formatLocal(anomaly.endedAt, timeZone),
      }));
    const detected = wrapMachineData(
      "detected_anomalies",
      JSON.stringify(redactor.redactValue(anomalies)),
    );

    const { value, calls } = await structuredOutput(
      deps.models.get("reasoning"),
      [
        new SystemMessage(triagePrompt(promptContext(deps))),
        new HumanMessage(
          `${state.question}\n\nAnomalies the app detected in the last two days:\n${detected}`,
        ),
      ],
      config,
      {
        name: "plan_investigation",
        description: "Record the focus of the investigation and the aspects to examine.",
        schema: planSchema,
      },
    );
    // One branch per aspect, even if the model listed one twice.
    const plan = value.aspects.filter(
      (aspect, index) => value.aspects.findIndex((other) => other.id === aspect.id) === index,
    );
    emit(config, { type: "plan.created", focus: value.focus, plan });
    return {
      focus: value.focus,
      plan,
      used: {
        modelCalls: calls.length,
        toolCalls: 0,
        tokens: calls.reduce((sum, usage) => sum + totalTokens(usage), 0),
      },
    };
  };
}
