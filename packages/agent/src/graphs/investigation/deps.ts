import { formatLocal } from "../../domain/time-range.ts";
import type { ClockPort, ModelPort } from "../../ports/index.ts";
import type { InvestigationContext } from "../../prompts/investigation/v1.ts";
import type { AgentTool } from "../../tools/tool.ts";

/** What the investigation graph is built from. */
export interface InvestigationGraphDeps {
  readonly models: ModelPort;
  readonly clock: ClockPort;
  readonly tools: readonly AgentTool[];
}

/** The time context every investigation prompt gets. */
export function promptContext(deps: Pick<InvestigationGraphDeps, "clock">): InvestigationContext {
  const at = deps.clock.now();
  const timeZone = deps.clock.timeZone();
  return {
    nowLocal: formatLocal(at, timeZone),
    timeZone,
    weekday: new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone }).format(at),
  };
}
