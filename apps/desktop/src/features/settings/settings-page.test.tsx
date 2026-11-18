import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useThemeStore } from "@/lib/theme.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderWithQuery } from "../../../test/render-app.tsx";
import { SettingsPage } from "./settings-page.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));

vi.mock(
  "@/lib/agent-client.ts",
  async () => (await import("../../../test/agent-mock.ts")).agentMock,
);

describe("Settings: theme", () => {
  beforeEach(resetIpc);
  afterEach(() => {
    localStorage.clear();
    useThemeStore.setState({ choice: "dark" });
    delete document.documentElement.dataset.theme;
  });

  it("offers dark, light and system, with dark as the default", async () => {
    renderWithQuery(<SettingsPage />);
    expect(await screen.findByRole("radio", { name: "Dark" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Light" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Follow system" })).not.toBeChecked();
  });

  it("keeps the chosen theme across a reload", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    await user.click(await screen.findByRole("radio", { name: "Light" }));
    expect(useThemeStore.getState().choice).toBe("light");

    // A reload: a fresh copy of the module reads what was persisted.
    vi.resetModules();
    const reloaded = await import("@/lib/theme.ts");
    expect(reloaded.useThemeStore.getState().choice).toBe("light");
    const uninstall = reloaded.installTheme();
    expect(document.documentElement.dataset.theme).toBe("light");
    uninstall();
  });
});

describe("Settings: collection and history", () => {
  beforeEach(resetIpc);

  it("shows the database size and the collection state", async () => {
    renderWithQuery(<SettingsPage />);
    expect(await screen.findByText("1.5 GB")).toBeInTheDocument();
    expect(screen.getByText("Collection is running")).toBeInTheDocument();
  });

  it("pauses and resumes collection", async () => {
    const user = userEvent.setup();
    let paused = false;
    commands.collectionStatus.mockImplementation(async () => ({
      paused,
      lastSampleTs: null,
      dbSizeBytes: 1024,
      sampleIntervalMs: null,
    }));
    commands.setCollectionPaused.mockImplementation(async (next) => {
      paused = next;
      return null;
    });
    renderWithQuery(<SettingsPage />);

    await user.click(await screen.findByRole("button", { name: "Pause collection" }));
    expect(commands.setCollectionPaused).toHaveBeenLastCalledWith(true);
    expect(await screen.findByText("Collection is paused")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Resume collection" }));
    expect(commands.setCollectionPaused).toHaveBeenLastCalledWith(false);
    expect(await screen.findByText("Collection is running")).toBeInTheDocument();
  });

  it("asks for confirmation, naming what is deleted, before removing anything", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "Delete history…" }));

    const dialog = await screen.findByRole("dialog", { name: "Delete all history?" });
    expect(dialog).toHaveTextContent("CPU, memory, energy, thermal and battery");
    expect(dialog).toHaveTextContent("login-item and disk-usage snapshots");
    expect(dialog).toHaveTextContent("cannot be undone");
    expect(commands.deleteHistory).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(commands.deleteHistory).not.toHaveBeenCalled();
  });

  it("deletes only after the user confirms, then closes the dialog", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "Delete history…" }));
    await user.click(await screen.findByRole("button", { name: "Delete all history" }));

    await waitFor(() => expect(commands.deleteHistory).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the dialog open and says why when deleting fails", async () => {
    const user = userEvent.setup();
    commands.deleteHistory.mockRejectedValue({ kind: "store", message: "database is busy" });
    renderWithQuery(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "Delete history…" }));
    await user.click(await screen.findByRole("button", { name: "Delete all history" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("database is busy");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows loading and error states for the collection status", async () => {
    commands.collectionStatus.mockReturnValueOnce(new Promise(() => {}));
    const loading = renderWithQuery(<SettingsPage />);
    expect(screen.getByRole("status", { name: "Loading collection status" })).toBeInTheDocument();
    loading.unmount();

    commands.collectionStatus.mockRejectedValue({ kind: "store", message: "status failed" });
    renderWithQuery(<SettingsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("status failed");
  });
});
