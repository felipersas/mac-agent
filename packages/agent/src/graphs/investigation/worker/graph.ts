import { type ConditionalEdgeRouter, END, START, StateGraph } from "@langchain/langgraph";
import { pendingToolCalls } from "../../../llm/messages.ts";
import { type RunContext, RunContextSchema } from "../../runtime/context.ts";
import { LIMITS } from "../aspects.ts";
import type { InvestigationGraphDeps } from "../deps.ts";
import { REPORT_TOOL } from "../schemas.ts";
import { createActNode, createThinkNode, report } from "./nodes.ts";
import { WorkerState } from "./state.ts";

/** After a turn: run the tools it asked for, or report (also when out of turns, or failed). */
const afterThink: ConditionalEdgeRouter<typeof WorkerState, RunContext, "act" | "report"> = (
  state,
) => {
  const calls = pendingToolCalls(state.messages);
  const reporting = calls.some((call) => call.name === REPORT_TOOL.name);
  const canAct =
    !state.failed && calls.length > 0 && !reporting && state.turns < LIMITS.workerTurns;
  return canAct ? "act" : "report";
};

/**
 * The worker subgraph: one aspect of an investigation, examined by a small
 * tool loop that must end in a report.
 *
 *   think <-> act
 *     \-> report
 *
 * It is added to the investigation graph as a node and started once per
 * aspect with `Send`, so several run in parallel.
 */
export function createWorkerGraph(deps: InvestigationGraphDeps) {
  return new StateGraph(WorkerState, RunContextSchema)
    .addNode("think", createThinkNode(deps))
    .addNode("act", createActNode(deps))
    .addNode("report", report)
    .addEdge(START, "think")
    .addConditionalEdges("think", afterThink, ["act", "report"])
    .addEdge("act", "think")
    .addEdge("report", END)
    .compile();
}
