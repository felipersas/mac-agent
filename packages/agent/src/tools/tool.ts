import type { ChartSpec } from "@mac-agent/shared";
import { z } from "zod";
import { type ResolvedRange, resolveTimeRange } from "../domain/time-range.ts";
import type { AnomalyStorePort, ClockPort, MetricsPort } from "../ports/index.ts";

/** What tools can reach. Read-only by construction: no port here can write. */
export interface ToolContext {
  readonly metrics: MetricsPort;
  readonly clock: ClockPort;
  /** Detected anomalies; absent where detection is not running (some tests). */
  readonly anomalies?: Pick<AnomalyStorePort, "list">;
  /** Id for the next chart of this run. */
  readonly nextChartId: () => string;
}

export type ToolErrorCode =
  | "invalid_input"
  | "invalid_range"
  | "not_found"
  | "no_data"
  | "internal";

export interface ToolError {
  readonly code: ToolErrorCode;
  /** What went wrong and what the agent can do about it. */
  readonly message: string;
  readonly suggestions?: readonly string[];
}

export type ToolOutcome =
  | { readonly ok: true; readonly data: Record<string, unknown>; readonly chart?: ChartSpec }
  | { readonly ok: false; readonly error: ToolError };

export interface AgentTool<Input = unknown> {
  readonly name: string;
  /** Shown to the model: when to use the tool and what it returns. */
  readonly description: string;
  readonly input: z.ZodType<Input>;
  readonly run: (input: Input, context: ToolContext) => ToolOutcome;
}

export function defineTool<Input>(tool: AgentTool<Input>): AgentTool<Input> {
  return tool;
}

export const fail = (
  code: ToolErrorCode,
  message: string,
  suggestions?: readonly string[],
): ToolOutcome => ({
  ok: false,
  error: { code, message, ...(suggestions === undefined ? {} : { suggestions }) },
});

export const rangeInput = z
  .string()
  .min(1)
  .describe(
    'Time range in the user\'s local time: "last 2 hours", "today", "yesterday afternoon", ' +
      '"yesterday 15:00-16:00", "2026-11-17 09:00-12:00" or "2026-11-17T15:00/2026-11-17T16:00".',
  );

/** Resolves a range input, or produces the error a tool should return. */
export function resolveRange(
  expression: string,
  context: ToolContext,
): { ok: true; range: ResolvedRange } | { ok: false; outcome: ToolOutcome } {
  const result = resolveTimeRange(expression, context.clock.now(), context.clock.timeZone());
  return result.ok ? result : { ok: false, outcome: fail("invalid_range", result.message) };
}

/** What a result says about the range it covered. */
export function describeRange(range: ResolvedRange): Record<string, string> {
  return { from: range.fromLocal, to: range.toLocal, timeZone: range.timeZone };
}

/** Largest JSON a tool may return, in characters. */
export const MAX_RESULT_CHARS = 2000;

const TRUNCATION_NOTE =
  "Lists were shortened to fit the size limit. Ask for a narrower range or a smaller limit to see more.";

/** The array inside `value` whose JSON is longest, if any can still shrink. */
function largestArray(value: unknown): unknown[] | null {
  let best: unknown[] | null = null;
  let bestSize = 0;
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      const size = JSON.stringify(node).length;
      if (node.length > 1 && size > bestSize) {
        best = node;
        bestSize = size;
      }
      node.forEach(visit);
    } else if (typeof node === "object" && node !== null) {
      Object.values(node).forEach(visit);
    }
  };
  visit(value);
  return best;
}

/**
 * Keeps a result within the size limit by halving its longest list until it
 * fits, and says so in the result.
 */
export function capResult(
  data: Record<string, unknown>,
  maxChars = MAX_RESULT_CHARS,
): Record<string, unknown> {
  if (JSON.stringify(data).length <= maxChars) {
    return data;
  }
  const capped = structuredClone(data);
  capped.truncated = TRUNCATION_NOTE;
  while (JSON.stringify(capped).length > maxChars) {
    const list = largestArray(capped);
    if (list === null) {
      return { truncated: "The result was too large to return. Ask for a narrower range." };
    }
    list.length = Math.ceil(list.length / 2);
  }
  return capped;
}

/** Runs a tool on untrusted input. Never throws: every failure is a structured error. */
export function executeTool(tool: AgentTool, rawInput: unknown, context: ToolContext): ToolOutcome {
  const parsed = tool.input.safeParse(rawInput);
  if (!parsed.success) {
    return fail(
      "invalid_input",
      `Invalid input for ${tool.name}: ${z.prettifyError(parsed.error)}`,
    );
  }
  try {
    const outcome = tool.run(parsed.data, context);
    return outcome.ok ? { ...outcome, data: capResult(outcome.data) } : outcome;
  } catch (error) {
    return fail(
      "internal",
      `${tool.name} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
