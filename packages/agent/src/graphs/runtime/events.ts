import type { RunEventBody } from "@mac-agent/shared";
import type { RunConfig } from "./context.ts";

/** Domain events a node may write. Steps, text deltas and usage are derived from the stream. */
export type NodeEvent = Extract<
  RunEventBody,
  {
    type:
      | "tool.called"
      | "tool.result"
      | "plan.created"
      | "message.completed"
      | "investigation.completed";
  }
>;

/**
 * Writes a domain event to the graph's custom stream (`streamMode: "custom"`).
 * The run stream turns it into a stored, ordered run event; a graph invoked
 * without streaming simply drops it.
 */
export function emit(config: RunConfig, event: NodeEvent): void {
  config.writer?.(event);
}
