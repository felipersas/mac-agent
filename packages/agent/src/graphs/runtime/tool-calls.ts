import { ToolMessage } from "@langchain/core/messages";
import type { ToolCall } from "@langchain/core/messages/tool";
import type { ChartSpec } from "@mac-agent/shared";
import { wrapMachineData } from "../../domain/redaction.ts";
import type { ClockPort } from "../../ports/index.ts";
import { type AgentTool, executeTool, fail, type ToolOutcome } from "../../tools/tool.ts";
import { contextOf, type RunConfig, throwIfAborted } from "./context.ts";
import { emit } from "./events.ts";

export interface ToolCallBudget {
  /** How many more tools may run; calls beyond it get an error result. */
  readonly remaining: number;
}

export interface ToolCallResults {
  /** One message per call, in order, so the history stays valid. */
  readonly messages: ToolMessage[];
  /** How many tools actually ran. */
  readonly executed: number;
  /** Evidence ids of the calls that succeeded. */
  readonly evidence: string[];
  readonly charts: ChartSpec[];
}

/**
 * Runs the tool calls of a model reply. Shared by every graph, because this
 * is where the agent's safety properties live:
 *
 * - the model's arguments are un-redacted before the tool sees them;
 * - every result is redacted and wrapped as data before it becomes a message,
 *   the only path from the machine to a model;
 * - every call gets an evidence id and a result, even when it is refused, so
 *   answers can cite it and the message history stays well-formed.
 */
export function runToolCalls(
  calls: readonly ToolCall[],
  tools: ReadonlyMap<string, AgentTool>,
  budget: ToolCallBudget,
  clock: ClockPort,
  config: RunConfig,
): ToolCallResults {
  const context = contextOf(config);
  const results: ToolCallResults = { messages: [], executed: 0, evidence: [], charts: [] };
  let executed = 0;

  for (const call of calls) {
    throwIfAborted(config);
    const started = clock.now();
    const evidenceId = context.evidence.next();
    const callId = call.id ?? evidenceId;
    const input = context.redactor.restoreValue(call.args);
    emit(config, { type: "tool.called", callId, tool: call.name, input });

    const tool = tools.get(call.name);
    let outcome: ToolOutcome;
    if (executed >= budget.remaining) {
      outcome = fail("internal", "Not run: the limit of tool calls for this answer was reached.");
    } else if (tool === undefined) {
      outcome = fail("invalid_input", `There is no tool named "${call.name}" here.`);
    } else {
      executed += 1;
      outcome = executeTool(tool, input, context.tools);
    }
    if (outcome.ok) {
      results.evidence.push(evidenceId);
      if (outcome.chart !== undefined) {
        results.charts.push(outcome.chart);
      }
    }
    const visible = outcome.ok ? { ok: true, data: outcome.data } : outcome;
    emit(config, {
      type: "tool.result",
      callId,
      tool: call.name,
      evidenceId,
      ok: outcome.ok,
      result: visible,
      durationMs: clock.now() - started,
    });
    results.messages.push(
      new ToolMessage({
        tool_call_id: callId,
        name: call.name,
        content: wrapMachineData(evidenceId, JSON.stringify(context.redactor.redactValue(visible))),
      }),
    );
  }
  return { ...results, executed };
}

/** Tools as offered to a model. */
export function toModelTools(tools: readonly AgentTool[]) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    schema: tool.input,
  }));
}
