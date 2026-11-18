import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SidecarState } from "@/lib/ipc.ts";
import { commands, events, resetIpc } from "../../../test/ipc-mock.ts";
import { AgentStatus } from "./agent-status.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));

const LABELS: [SidecarState, string][] = [
  ["starting", "Agent starting"],
  ["ready", "Agent ready"],
  ["restarting", "Agent restarting"],
  ["unavailable", "Agent unavailable"],
];

describe("AgentStatus", () => {
  beforeEach(() => {
    resetIpc();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ status: "ok", version: "0.1.0", uptimeMs: 1000 }),
      })),
    );
  });

  it("renders every state from the sidecar state events", async () => {
    render(<AgentStatus />);
    for (const [state, label] of LABELS) {
      act(() => events.sidecarStateChanged.emit({ state }));
      expect(await screen.findByText(label)).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveAttribute("data-state", state);
    }
  });

  it("starts from the current state and offers Retry only when unavailable", async () => {
    commands.getSidecarState.mockResolvedValue("unavailable");
    const user = userEvent.setup();
    render(<AgentStatus />);

    expect(await screen.findByText("Agent unavailable")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(commands.retrySidecar).toHaveBeenCalledOnce();

    act(() => events.sidecarStateChanged.emit({ state: "ready" }));
    expect(await screen.findByText("Agent ready")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("shows the agent version once the health check passes", async () => {
    commands.getSidecarState.mockResolvedValue("ready");
    render(<AgentStatus />);
    expect(await screen.findByText("v0.1.0")).toBeInTheDocument();
  });
});
