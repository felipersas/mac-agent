import type { SidecarState } from "../../lib/ipc.ts";
import { type Health, useAgentStatus } from "./use-agent-status.ts";

const LABELS: Record<SidecarState, string> = {
  starting: "Agent starting",
  ready: "Agent ready",
  restarting: "Agent restarting",
  unavailable: "Agent unavailable",
};

function detail(state: SidecarState, health: Health): string {
  if (state !== "ready") {
    return state === "unavailable" ? "The agent failed to start repeatedly." : "";
  }
  switch (health.status) {
    case "ok":
      return `v${health.version}`;
    case "failed":
      return `Health check failed: ${health.reason}`;
    default:
      return "Checking health";
  }
}

export function AgentStatus() {
  const { state, health, retry } = useAgentStatus();
  return (
    <output className="agent-status" data-state={state} aria-live="polite">
      <span className="agent-status-dot" aria-hidden="true" />
      <span className="agent-status-label">{LABELS[state]}</span>
      <span className="agent-status-detail">{detail(state, health)}</span>
      {state === "unavailable" ? (
        <button type="button" onClick={retry}>
          Retry
        </button>
      ) : null}
    </output>
  );
}
