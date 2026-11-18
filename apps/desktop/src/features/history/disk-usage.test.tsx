import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { disk, diskEntry, GIB } from "../../../test/fixtures.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderWithQuery } from "../../../test/render-app.tsx";
import { buildDiskRows, DiskUsage } from "./disk-usage.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));

const HOME = "/Users/ana";
const ENTRIES = [
  diskEntry(`${HOME}/Library/Caches`, { bytes: 2 * GIB, previousBytes: 1 * GIB }),
  diskEntry(`${HOME}/Library`, { bytes: 5 * GIB, previousBytes: 4 * GIB }),
  diskEntry(`${HOME}/Documents`, { bytes: null, previousBytes: null, noAccess: true }),
  diskEntry(`${HOME}/Projects`, { bytes: 1 * GIB, previousBytes: 3 * GIB }),
  diskEntry(`${HOME}/Music`, { bytes: 3 * GIB, previousBytes: null }),
];

function row(text: string): HTMLElement {
  const element = screen.getByText(text).closest("tr");
  if (element === null) {
    throw new Error(`no row for ${text}`);
  }
  return element;
}

describe("buildDiskRows", () => {
  it("nests depth-2 rows under their parent and shortens paths to ~/", () => {
    const rows = buildDiskRows(ENTRIES);
    expect(rows.map((entry) => entry.display)).toEqual([
      "~/Library",
      "~/Music",
      "~/Projects",
      "~/Documents",
    ]);
    expect(rows[0]?.children.map((child) => child.display)).toEqual(["~/Library/Caches"]);
  });

  it("copes with no entries", () => {
    expect(buildDiskRows([])).toEqual([]);
  });
});

describe("DiskUsage", () => {
  beforeEach(() => {
    resetIpc();
    commands.diskUsage.mockResolvedValue(disk(ENTRIES));
  });

  it("shows the change since the previous snapshot", async () => {
    renderWithQuery(<DiskUsage />);
    await screen.findByText("~/Library");
    expect(row("~/Library")).toHaveTextContent("5.0 GB");
    expect(row("~/Library")).toHaveTextContent("+1.0 GB");
    expect(row("~/Projects")).toHaveTextContent("−2.0 GB");
    // A folder with no earlier measurement has no change to show.
    expect(within(row("~/Music")).getAllByRole("cell")[2]).toHaveTextContent("–");
    expect(screen.getByText(/Change since/)).toBeInTheDocument();
  });

  it("shows 'No access' for an unmeasurable folder, never zero bytes", async () => {
    renderWithQuery(<DiskUsage />);
    await screen.findByText("~/Documents");
    const documents = row("~/Documents");
    expect(within(documents).getByText("No access")).toBeInTheDocument();
    expect(documents).not.toHaveTextContent(/\b0 B\b/);
    expect(within(documents).getAllByRole("cell")[2]).toHaveTextContent("–");
  });

  it("nests depth-2 folders under an expandable parent", async () => {
    const user = userEvent.setup();
    renderWithQuery(<DiskUsage />);
    await screen.findByText("~/Library");
    expect(screen.queryByText("~/Library/Caches")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Projects/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Expand ~/Library" }));
    expect(row("~/Library/Caches")).toHaveTextContent("2.0 GB");
    expect(row("~/Library/Caches")).toHaveTextContent("+1.0 GB");

    await user.click(screen.getByRole("button", { name: "Collapse ~/Library" }));
    expect(screen.queryByText("~/Library/Caches")).not.toBeInTheDocument();
  });

  it("shows empty, loading and error states", async () => {
    commands.diskUsage.mockResolvedValue(disk([], { ts: null, previousTs: null }));
    const empty = renderWithQuery(<DiskUsage />);
    expect(await screen.findByText("No disk snapshot yet")).toBeInTheDocument();
    expect(screen.getByText("No earlier snapshot to compare with")).toBeInTheDocument();
    empty.unmount();

    commands.diskUsage.mockReturnValue(new Promise(() => {}));
    const loading = renderWithQuery(<DiskUsage />);
    expect(screen.getByRole("status", { name: "Loading disk usage" })).toBeInTheDocument();
    loading.unmount();

    commands.diskUsage.mockRejectedValue({ kind: "store", message: "scan failed" });
    renderWithQuery(<DiskUsage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("scan failed");
  });
});
