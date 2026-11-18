import type { GraphNode } from "@langchain/langgraph";
import type { Investigation } from "@mac-agent/shared";
import { buildAnswer } from "../../../domain/citations.ts";
import { contextOf, type RunContext } from "../../runtime/context.ts";
import { emit } from "../../runtime/events.ts";
import type { InvestigationState } from "../state.ts";

/** Restores placeholders and publishes the investigation and its written conclusion. */
export const finalize: GraphNode<typeof InvestigationState, RunContext> = (state, config) => {
  const { redactor, evidence } = contextOf(config);
  if (state.conclusion === null) {
    throw new Error("The investigation ended without a conclusion.");
  }
  const investigation: Investigation = {
    focus: redactor.restore(state.focus),
    plan: state.plan.map((aspect) => ({ ...aspect, brief: redactor.restore(aspect.brief) })),
    aspectStatus: state.aspectStatus,
    findings: state.findings.map((finding) => ({
      ...finding,
      claim: redactor.restore(finding.claim),
      subject: finding.subject === null ? null : redactor.restore(finding.subject),
    })),
    conclusion: redactor.restoreValue(state.conclusion),
    rounds: state.round,
  };
  const answer = buildAnswer(investigation.conclusion.summary, evidence.count(), []);
  emit(config, { type: "investigation.completed", investigation });
  emit(config, { type: "message.completed", answer });
  return { investigation, answer };
};
