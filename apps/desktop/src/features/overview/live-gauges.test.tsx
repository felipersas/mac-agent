import { focusManager } from "@tanstack/react-query";
import { renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installVisibilityTracking } from "@/lib/visibility.ts";
import { GIB, live } from "../../../test/fixtures.ts";
import { commands, events, resetIpc } from "../../../test/ipc-mock.ts";
import { renderWithQuery } from "../../../test/render-app.tsx";
import { LiveGauges } from "./live-gauges.tsx";
import { LIVE_REFRESH_MS, useLiveSnapshot } from "./queries.ts";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));

describe("LiveGauges", () => {
  beforeEach(resetIpc);

  it("shows every live value in readable units", async () => {
    renderWithQuery(<LiveGauges />);
    expect(await screen.findByText("42%")).toBeInTheDocument();
    expect(screen.getByText("12.0 GB")).toBeInTheDocument();
    expect(screen.getByText("of 16.0 GB")).toBeInTheDocument();
    expect(screen.getByText("Normal")).toBeInTheDocument();
    expect(screen.getByText("200 GB")).toBeInTheDocument();
    expect(screen.getByText("80%")).toBeInTheDocument();
    expect(screen.getByText("Plugged in")).toBeInTheDocument();
    expect(screen.getByText("Nominal")).toBeInTheDocument();
  });

  it("says so when there is no battery", async () => {
    commands.liveSnapshot.mockResolvedValue(live({ batteryPct: null, onAc: null }));
    renderWithQuery(<LiveGauges />);
    expect(await screen.findByText("No battery")).toBeInTheDocument();
  });

  it("names pressure and thermal levels in words, not only by color", async () => {
    commands.liveSnapshot.mockResolvedValue(
      live({ memPressure: 2, thermalState: 1, memUsed: 15 * GIB }),
    );
    renderWithQuery(<LiveGauges />);
    await screen.findByText("Critical");
    expect(screen.getByText("Critical").closest("[data-severity]")).toHaveAttribute(
      "data-severity",
      "crit",
    );
    expect(screen.getByText("Fair").closest("[data-severity]")).toHaveAttribute(
      "data-severity",
      "warn",
    );
  });

  it("explains the wait before the first sample", async () => {
    commands.liveSnapshot.mockResolvedValue(null);
    renderWithQuery(<LiveGauges />);
    expect(await screen.findByText("Waiting for the first sample")).toBeInTheDocument();
  });

  it("shows a loading state, then an error with its reason", async () => {
    commands.liveSnapshot.mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = renderWithQuery(<LiveGauges />);
    expect(screen.getByRole("status", { name: "Loading live values" })).toBeInTheDocument();
    unmount();

    commands.liveSnapshot.mockRejectedValue({ kind: "store", message: "database is locked" });
    renderWithQuery(<LiveGauges />);
    expect(await screen.findByRole("alert")).toHaveTextContent("database is locked");
  });
});

describe("live polling", () => {
  beforeEach(() => {
    resetIpc();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    focusManager.setFocused(undefined);
  });

  it("refreshes at least every 5 seconds while visible", async () => {
    const { wrapper } = renderWithQuery(null);
    renderHook(() => useLiveSnapshot(), { wrapper });
    await vi.advanceTimersByTimeAsync(15_000);
    // The first read plus three refreshes in 15 seconds.
    expect(commands.liveSnapshot.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("stops polling while hidden and resumes when visible again", async () => {
    const { wrapper } = renderWithQuery(null);
    renderHook(() => useLiveSnapshot(), { wrapper });
    await vi.advanceTimersByTimeAsync(0);
    expect(commands.liveSnapshot).toHaveBeenCalledTimes(1);

    focusManager.setFocused(false);
    await vi.advanceTimersByTimeAsync(5 * LIVE_REFRESH_MS);
    expect(commands.liveSnapshot).toHaveBeenCalledTimes(1);

    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS);
    expect(commands.liveSnapshot.mock.calls.length).toBeGreaterThan(1);
  });

  it("treats a window hidden to the menu bar as hidden", async () => {
    const uninstall = installVisibilityTracking();
    const { wrapper } = renderWithQuery(null);
    renderHook(() => useLiveSnapshot(), { wrapper });
    await vi.advanceTimersByTimeAsync(0);
    const before = commands.liveSnapshot.mock.calls.length;

    events.windowVisibilityChanged.emit({ visible: false });
    await vi.advanceTimersByTimeAsync(4 * LIVE_REFRESH_MS);
    expect(commands.liveSnapshot).toHaveBeenCalledTimes(before);

    events.windowVisibilityChanged.emit({ visible: true });
    await vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS);
    expect(commands.liveSnapshot.mock.calls.length).toBeGreaterThan(before);
    uninstall();
  });
});
