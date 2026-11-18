import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatDate } from "@/lib/format.ts";
import { DAY_MS, loginItem } from "../../../test/fixtures.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderWithQuery } from "../../../test/render-app.tsx";
import { LoginItems } from "./login-items.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));

function row(label: string): HTMLElement {
  const element = screen.getByText(label).closest("tr");
  if (element === null) {
    throw new Error(`no row for ${label}`);
  }
  return element;
}

describe("LoginItems", () => {
  beforeEach(resetIpc);

  it("shows first-seen dates and marks only recent additions as new", async () => {
    const now = Date.now();
    commands.listLoginItems.mockResolvedValue([
      loginItem({ label: "recent.agent", firstSeen: now - 2 * DAY_MS, isNew: true }),
      loginItem({ label: "stale.agent", firstSeen: now - 30 * DAY_MS, isNew: true }),
      loginItem({ label: "baseline.agent", firstSeen: now - 2 * DAY_MS, isNew: false }),
      loginItem({ label: "unknown.agent", firstSeen: null, isNew: true, enabled: false }),
    ]);
    renderWithQuery(<LoginItems />);
    await screen.findByText("recent.agent");

    expect(within(row("recent.agent")).getByText("New")).toBeInTheDocument();
    expect(within(row("recent.agent")).getByText(formatDate(now - 2 * DAY_MS))).toBeInTheDocument();
    expect(within(row("stale.agent")).queryByText("New")).not.toBeInTheDocument();
    expect(within(row("baseline.agent")).queryByText("New")).not.toBeInTheDocument();
    expect(within(row("unknown.agent")).queryByText("New")).not.toBeInTheDocument();
    expect(within(row("unknown.agent")).getByText("Disabled")).toBeInTheDocument();
  });

  it("shows empty, loading and error states", async () => {
    commands.listLoginItems.mockResolvedValue([]);
    const empty = renderWithQuery(<LoginItems />);
    expect(await screen.findByText("No login items recorded yet")).toBeInTheDocument();
    empty.unmount();

    commands.listLoginItems.mockReturnValue(new Promise(() => {}));
    const loading = renderWithQuery(<LoginItems />);
    expect(screen.getByRole("status", { name: "Loading login items" })).toBeInTheDocument();
    loading.unmount();

    commands.listLoginItems.mockRejectedValue({ kind: "store", message: "no snapshot" });
    renderWithQuery(<LoginItems />);
    expect(await screen.findByRole("alert")).toHaveTextContent("no snapshot");
  });
});
