import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { GraphNode } from "@langchain/langgraph";
import type { Conclusion } from "@mac-agent/shared";
import { totalTokens } from "../../../llm/call-model.ts";
import { structuredOutput } from "../../../llm/structured-output.ts";
import { synthesisPrompt } from "../../../prompts/investigation/v1.ts";
import type { RunContext } from "../../runtime/context.ts";
import { LIMITS } from "../aspects.ts";
import { type InvestigationGraphDeps, promptContext } from "../deps.ts";
import { concludeSchema } from "../schemas.ts";
import type { InvestigationState } from "../state.ts";

/** The conclusion when no branch produced a finding: said plainly, with no model call. */
function noFindings(failed: readonly string[]): Conclusion {
  return {
    cause: null,
    confidence: "low",
    summary:
      "No cause was found: the examination produced no findings backed by recorded data" +
      (failed.length > 0 ? ` (${failed.join(", ")} could not be examined).` : "."),
    ruledOut: [],
    unknowns: failed.map((id) => `The ${id} aspect could not be examined.`),
    recommendations: [],
  };
}

/**
 * Runs once all branches of a round have finished and connects their
 * findings into a conclusion. It may ask for one aspect to be examined
 * further, which starts a second and final round.
 */
export function createSynthesizeNode(
  deps: InvestigationGraphDeps,
): GraphNode<typeof InvestigationState, RunContext> {
  return async (state, config) => {
    const round = state.round + 1;
    const failed = Object.entries(state.aspectStatus)
      .filter(([, status]) => status === "failed")
      .map(([id]) => id);
    if (state.findings.length === 0) {
      return { conclusion: noFindings(failed), followup: null, round };
    }
    const findings = state.findings
      .map(
        (finding) =>
          `- [${finding.aspect}] ${finding.claim} (evidence: ${finding.evidenceIds.join(", ")})`,
      )
      .join("\n");
    const lastRound = round >= LIMITS.rounds;
    const { value, calls } = await structuredOutput(
      deps.models.get("reasoning"),
      [
        new SystemMessage(synthesisPrompt(promptContext(deps))),
        new HumanMessage(
          `The owner asked: ${state.question}\nFocus: ${state.focus}\n\nFindings:\n${findings}` +
            (failed.length > 0
              ? `\n\nNot examined (the worker failed): ${failed.join(", ")}`
              : "") +
            (lastRound ? "\n\nThis is the final round: set followup to null." : ""),
        ),
      ],
      config,
      {
        name: "conclude",
        description: "Record the conclusion of the investigation.",
        schema: concludeSchema,
      },
    );
    const { followup, ...conclusion } = value;
    return {
      conclusion,
      followup: lastRound ? null : followup,
      round,
      used: {
        modelCalls: calls.length,
        toolCalls: 0,
        tokens: calls.reduce((sum, usage) => sum + totalTokens(usage), 0),
      },
    };
  };
}
