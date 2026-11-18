import { END, START, StateGraph } from "@langchain/langgraph";
import type { Report } from "@mac-agent/shared";
import type { TimeRange } from "../../domain/metrics.ts";
import {
  createCollectNode,
  createRenderNode,
  createWriteNode,
  type ReportGraphDeps,
  validate,
} from "./nodes.ts";
import { ReportState, type ReportStateType } from "./state.ts";

/** Drafts the model may write: the first, and one correction. */
const MAX_ATTEMPTS = 2;

/** A draft that breaks the rule goes back to the writer once; then it is rendered anyway. */
const afterValidate = (state: ReportStateType): "write" | "render" =>
  state.problems !== null && state.writtenByModel && state.attempts < MAX_ATTEMPTS
    ? "write"
    : "render";

/**
 * A report is a pipeline with one loop, not an agent:
 *
 *   collect -> write -> validate -> render
 *                ^---------'  (one correction)
 *
 * Code computes the facts and checks the text; the model only writes prose
 * around placeholders. A report therefore cannot show a number the data does
 * not contain.
 */
export function createReportGraph(deps: ReportGraphDeps) {
  return new StateGraph(ReportState)
    .addNode("collect", createCollectNode(deps))
    .addNode("write", createWriteNode(deps))
    .addNode("validate", validate)
    .addNode("render", createRenderNode(deps))
    .addEdge(START, "collect")
    .addEdge("collect", "write")
    .addEdge("write", "validate")
    .addConditionalEdges("validate", afterValidate, ["write", "render"])
    .addEdge("render", END)
    .compile();
}

export type ReportGraph = ReturnType<typeof createReportGraph>;

/** Runs the report graph for a range and returns the finished report. */
export async function generateReport(
  graph: ReportGraph,
  range: TimeRange,
  kind: Report["kind"],
  signal?: AbortSignal,
): Promise<Report> {
  const state = await graph.invoke({ range, kind }, signal === undefined ? {} : { signal });
  if (state.report === null) {
    throw new Error("The report graph ended without a report.");
  }
  return state.report;
}
