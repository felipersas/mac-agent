import { END, START, StateGraph } from "@langchain/langgraph";
import { RunContextSchema } from "../runtime/context.ts";
import type { StreamProfile } from "../runtime/run-stream.ts";
import type { InvestigationGraphDeps } from "./deps.ts";
import { finalize } from "./nodes/finalize.ts";
import { createSynthesizeNode } from "./nodes/synthesize.ts";
import { createTriageNode } from "./nodes/triage.ts";
import { afterSynthesis, fanOut } from "./routing.ts";
import { InvestigationState } from "./state.ts";
import { createWorkerGraph } from "./worker/graph.ts";

/**
 * An investigation:
 *
 *   triage --Send per aspect--> investigate (xN, parallel) --> synthesize --> finalize
 *                                    ^                             |
 *                                    +------ one follow-up --------+
 *
 * `investigate` is the worker subgraph, started once per aspect. Workers
 * write to reducer channels (`findings`, `aspectStatus`, `used`), which is
 * how their results come together before `synthesize` runs.
 */
export function createInvestigationGraph(deps: InvestigationGraphDeps) {
  return new StateGraph(InvestigationState, RunContextSchema)
    .addNode("triage", createTriageNode(deps))
    .addNode("investigate", createWorkerGraph(deps))
    .addNode("synthesize", createSynthesizeNode(deps))
    .addNode("finalize", finalize)
    .addEdge(START, "triage")
    .addConditionalEdges("triage", fanOut, ["investigate", "synthesize"])
    .addEdge("investigate", "synthesize")
    .addConditionalEdges("synthesize", afterSynthesis, ["investigate", "finalize"])
    .addEdge("finalize", END)
    .compile();
}

export type InvestigationGraph = ReturnType<typeof createInvestigationGraph>;

/**
 * How the investigation's stream is shown. Each worker is a branch named
 * after its aspect, with its own steps inside.
 */
export const INVESTIGATION_STREAM: StreamProfile = {
  steps: {
    triage: "triage",
    investigate: "investigate",
    synthesize: "synthesize",
    finalize: "finalize",
    think: "agent",
    act: "tools",
  },
  speaking: [],
  branch: (node, input) =>
    node === "investigate"
      ? (input as { aspect?: { id?: string } } | undefined)?.aspect?.id
      : undefined,
};
