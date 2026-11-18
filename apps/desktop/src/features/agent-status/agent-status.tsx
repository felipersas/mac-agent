import { Button } from "@/components/ui/button.tsx";
import type { SidecarState } from "@/lib/ipc.ts";
import { cn } from "@/lib/utils.ts";
import { type Health, useAgentStatus } from "./use-agent-status.ts";

const LABELS: Record<SidecarState, string> = {
  starting: "Agent starting",
  ready: "Agent ready",
  restarting: "Agent restarting",
  unavailable: "Agent unavailable",
};

// Each state has its own shape, so it reads without color.
const MARKS: Record<SidecarState, string> = {
  starting: "rounded-full border border-text-muted",
  ready: "rounded-full bg-ok",
  restarting: "rounded-full border border-warn border-dashed",
  unavailable: "rounded-[1px] bg-crit",
};

function detail(state: SidecarState, health: Health): string {
  if (state !== "ready") {
    return state === "unavailable" ? "It failed to start repeatedly." : "";
  }
  switch (health.status) {
    case "ok":
      return `v${health.version}`;
    case "failed":
      return `Health check failed: ${health.reason}`;
    default:
      return "";
  }
}

/** Whether the agent is ready, shown in the same place on every screen. */
export function AgentStatus() {
  const { state, health, retry } = useAgentStatus();
  const note = detail(state, health);
  return (
    <output className="flex flex-col gap-1 px-3 py-2 text-xs" data-state={state} aria-live="polite">
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className={cn("size-2 shrink-0", MARKS[state])} />
        <span>{LABELS[state]}</span>
      </span>
      {note === "" ? null : <span className="text-text-muted">{note}</span>}
      {state === "unavailable" ? (
        <Button size="sm" variant="outline" className="mt-1 h-6 self-start" onClick={retry}>
          Retry
        </Button>
      ) : null}
    </output>
  );
}
