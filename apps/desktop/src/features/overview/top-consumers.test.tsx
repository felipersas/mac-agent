import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { top } from "../../../test/fixtures.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderWithQuery } from "../../../test/render-app.tsx";
import { TOP_WINDOW_MS } from "./queries.ts";
import { groupByApp, TopConsumers } from "./top-consumers.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));

const PROCESSES = [
  top("Google Chrome", 30, { appGroup: "Google Chrome", id: 1, share: 0.3 }),
  top("Google Chrome Helper (GPU)", 15, { appGroup: "Google Chrome", id: 2, share: 0.15 }),
  top("Google Chrome Helper (Renderer)", 5, { appGroup: "Google Chrome", id: 3, share: 0.05 }),
  top("Xcode", 12, { id: 4, share: 0.12 }),
  top("Safari", 8, { appGroup: "Safari", id: 5, share: 0.08 }),
];

describe("groupByApp", () => {
  it("sums processes by appGroup, falling back to the process name", () => {
    const rows = groupByApp(PROCESSES);
    expect(rows.map((row) => [row.key, row.avg])).toEqual([
      ["Google Chrome", 50],
      ["Xcode", 12],
      ["Safari", 8],
    ]);
    expect(rows[0]?.processes.map((process) => process.name)[0]).toBe("Google Chrome");
  });
});

describe("TopConsumers", () => {
  beforeEach(() => {
    resetIpc();
    commands.topConsumers.mockResolvedValue(PROCESSES);
  });

  it("queries per-process usage over the last seconds and lists applications", async () => {
    renderWithQuery(<TopConsumers />);
    const chrome = await screen.findByRole("button", { name: "Expand Google Chrome" });
    expect(chrome).toHaveAttribute("aria-expanded", "false");

    const request = commands.topConsumers.mock.calls[0]?.[0];
    expect(request).toMatchObject({ metric: "cpu", groupBy: "process" });
    expect((request?.toMs ?? 0) - (request?.fromMs ?? 0)).toBe(TOP_WINDOW_MS);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent)).toEqual([
      "Google Chrome3 processes",
      "Xcode",
      "Safari",
    ]);
    expect(within(rows[0] as HTMLElement).getAllByRole("cell")[1]).toHaveTextContent("50%");
  });

  it("expands an application into its processes and collapses it again", async () => {
    const user = userEvent.setup();
    renderWithQuery(<TopConsumers />);
    await user.click(await screen.findByRole("button", { name: "Expand Google Chrome" }));

    expect(screen.getByText("Google Chrome Helper (GPU)")).toBeInTheDocument();
    expect(screen.getByText("Google Chrome Helper (Renderer)")).toBeInTheDocument();
    const helper = screen.getByText("Google Chrome Helper (GPU)").closest("tr");
    expect(within(helper as HTMLElement).getAllByRole("cell")[1]).toHaveTextContent("15%");

    await user.click(screen.getByRole("button", { name: "Collapse Google Chrome" }));
    expect(screen.queryByText("Google Chrome Helper (GPU)")).not.toBeInTheDocument();
  });

  it("does not offer expansion for a single-process application", async () => {
    renderWithQuery(<TopConsumers />);
    await screen.findByText("Xcode");
    expect(screen.queryByRole("button", { name: /Xcode/ })).not.toBeInTheDocument();
  });

  it("switches metric and formats values in its unit", async () => {
    const user = userEvent.setup();
    commands.topConsumers.mockImplementation(async (request) =>
      request.metric === "memory"
        ? [top("Safari", 1_610_612_736, { appGroup: "Safari", id: 5 })]
        : PROCESSES,
    );
    renderWithQuery(<TopConsumers />);
    await screen.findByText("Xcode");

    await user.click(screen.getByRole("tab", { name: "Memory" }));
    expect(await screen.findByText("1.5 GB")).toBeInTheDocument();
    expect(commands.topConsumers).toHaveBeenLastCalledWith(
      expect.objectContaining({ metric: "memory", groupBy: "process" }),
    );
  });

  it("shows loading, empty and error states", async () => {
    commands.topConsumers.mockReturnValueOnce(new Promise(() => {}));
    const first = renderWithQuery(<TopConsumers />);
    expect(screen.getByRole("status", { name: "Loading top consumers" })).toBeInTheDocument();
    first.unmount();

    commands.topConsumers.mockResolvedValue([]);
    const second = renderWithQuery(<TopConsumers />);
    expect(await screen.findByText("No usage recorded yet")).toBeInTheDocument();
    second.unmount();

    commands.topConsumers.mockRejectedValue({ kind: "store", message: "query failed" });
    renderWithQuery(<TopConsumers />);
    expect(await screen.findByRole("alert")).toHaveTextContent("query failed");
  });
});
