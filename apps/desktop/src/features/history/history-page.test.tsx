import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SeriesRequest, SeriesTarget } from "@/lib/ipc.ts";
import { charts, lastOption, resetCharts } from "../../../test/fake-echarts.ts";
import { DAY_MS, START, seriesResponse, top } from "../../../test/fixtures.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderApp } from "../../../test/render-app.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));
vi.mock("@/lib/chart/echarts.ts", () =>
  import("../../../test/fake-echarts.ts").then((module) => module.echartsMock),
);

const FROM = START;
const TO = START + 6 * 3_600_000;
const RANGE_URL = `/history?from=${FROM}&to=${TO}`;
const CHART_COUNT = 6;

function liveCharts() {
  return charts.filter((chart) => !chart.disposed);
}

async function chartsReady() {
  await waitFor(() => expect(liveCharts()).toHaveLength(CHART_COUNT));
}

function requestedTargets(): SeriesTarget[] {
  return commands.querySeries.mock.calls.map(([request]) => request.target);
}

function describeTarget(target: SeriesTarget): string {
  return target.kind === "system"
    ? target.metric
    : `${target.kind}:${"metric" in target ? target.metric : ""}`;
}

describe("History: range in the URL", () => {
  beforeEach(() => {
    resetIpc();
    resetCharts();
  });

  it("restores a custom range, view and isolated app from the URL", async () => {
    commands.topConsumers.mockResolvedValue([top("Safari", 12, { appGroup: "Safari" })]);
    renderApp(`${RANGE_URL}&view=charts&app=Safari`);
    await chartsReady();

    const requests: SeriesRequest[] = commands.querySeries.mock.calls.map(([request]) => request);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.fromMs === FROM && request.toMs === TO)).toBe(true);
    expect(commands.topConsumers).toHaveBeenCalledWith(
      expect.objectContaining({ fromMs: FROM, toMs: TO, groupBy: "appGroup" }),
    );
    expect(screen.getByRole("tab", { name: "Charts" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: "Isolate Safari" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toBeChecked();
    }
  });

  it("restores a preset and the chosen view", async () => {
    renderApp("/history?preset=7d&view=disk");
    expect(await screen.findByRole("tab", { name: "Disk" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText("No disk snapshot yet")).toBeInTheDocument();
    // The range picker only belongs to the charts view.
    expect(screen.queryByRole("radio", { name: "Last 7 days" })).not.toBeInTheDocument();
  });

  it("selects a preset and resolves it against the clock", async () => {
    const user = userEvent.setup();
    const { history } = renderApp("/history");
    await chartsReady();
    expect(screen.getByRole("radio", { name: "Last 24 hours" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Last 7 days" }));

    await waitFor(() => expect(history.location.search).toBe("?preset=7d"));
    expect(screen.getByRole("radio", { name: "Last 7 days" })).toBeChecked();
    await waitFor(() => {
      const last = commands.querySeries.mock.calls.at(-1)?.[0];
      expect((last?.toMs ?? 0) - (last?.fromMs ?? 0)).toBe(7 * DAY_MS);
    });
  });

  it("applies a custom range and keeps it in the URL", async () => {
    const user = userEvent.setup();
    const { history } = renderApp("/history");
    await chartsReady();

    const [from, to] = screen.getAllByLabelText(/^(From|To)$/);
    expect(from).toBeDefined();
    fireEvent.change(from as HTMLElement, { target: { value: "2027-01-10T08:00" } });
    fireEvent.change(to as HTMLElement, { target: { value: "2027-01-11T09:30" } });
    await user.click(screen.getByRole("button", { name: "Apply" }));

    const fromMs = new Date("2027-01-10T08:00").getTime();
    const toMs = new Date("2027-01-11T09:30").getTime();
    await waitFor(() => expect(history.location.search).toBe(`?from=${fromMs}&to=${toMs}`));
    await waitFor(() =>
      expect(commands.querySeries).toHaveBeenLastCalledWith(
        expect.objectContaining({ fromMs, toMs }),
      ),
    );
  });

  it("will not apply an end that is not after the start", async () => {
    renderApp("/history");
    await chartsReady();
    const [from, to] = screen.getAllByLabelText(/^(From|To)$/);
    fireEvent.change(from as HTMLElement, { target: { value: "2027-01-10T08:00" } });
    fireEvent.change(to as HTMLElement, { target: { value: "2027-01-10T07:00" } });
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(screen.getByText(/at least a minute/)).toBeInTheDocument();
  });

  it("keeps the view in the URL when switching tabs", async () => {
    const user = userEvent.setup();
    const { history } = renderApp(RANGE_URL);
    await chartsReady();
    await user.click(screen.getByRole("tab", { name: "Login items" }));
    await waitFor(() => expect(history.location.search).toContain("view=login-items"));
    expect(history.location.search).toContain(`from=${FROM}`);
  });
});

describe("History: synchronized charts", () => {
  beforeEach(() => {
    resetIpc();
    resetCharts();
  });

  it("stacks CPU, memory, pressure, energy, thermal and battery in one group", async () => {
    renderApp(RANGE_URL);
    await chartsReady();

    expect(liveCharts().map((chart) => chart.group)).toEqual(Array(CHART_COUNT).fill("history"));
    expect(new Set(requestedTargets().map(describeTarget))).toEqual(
      new Set([
        "cpuPct",
        "memUsed",
        "memPressure",
        "allProcesses:energy",
        "thermalState",
        "batteryPct",
      ]),
    );
  });

  it("dragging on one chart moves every chart and the URL to that range", async () => {
    const { history } = renderApp(RANGE_URL);
    await chartsReady();
    const from = FROM + 3_600_000;
    const to = from + 20 * 60_000;

    act(() => liveCharts()[2]?.handlers.brushEnd?.({ areas: [{ coordRange: [from, to] }] }));

    await waitFor(() => expect(history.location.search).toBe(`?from=${from}&to=${to}`));
    // The same six canvases move; none is torn down and rebuilt while the new range loads.
    await waitFor(() => {
      expect(liveCharts()).toHaveLength(CHART_COUNT);
      for (const chart of liveCharts()) {
        expect(lastOption(chart).xAxis).toMatchObject({ min: from, max: to });
      }
    });
    expect(charts).toHaveLength(CHART_COUNT);
  });
});

describe("History: per-application breakdown", () => {
  beforeEach(() => {
    resetIpc();
    resetCharts();
    commands.topConsumers.mockResolvedValue([
      top("Google Chrome", 40, { appGroup: "Google Chrome", share: 0.4 }),
      top("Xcode", 10, { share: 0.1 }),
    ]);
  });

  it("ranks applications for exactly the selected range, per metric", async () => {
    const user = userEvent.setup();
    renderApp(RANGE_URL);
    const chrome = await screen.findByText("Google Chrome");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent)).toEqual([
      "Google Chrome",
      "Xcode",
    ]);
    expect(chrome.closest("tr")).toHaveTextContent("40%");
    expect(commands.topConsumers).toHaveBeenCalledWith({
      metric: "cpu",
      groupBy: "appGroup",
      fromMs: FROM,
      toMs: TO,
      limit: 15,
    });

    await user.click(screen.getByRole("tab", { name: "Energy" }));
    await waitFor(() =>
      expect(commands.topConsumers).toHaveBeenLastCalledWith(
        expect.objectContaining({ metric: "energy", fromMs: FROM, toMs: TO }),
      ),
    );
  });

  it("isolating an application adds its series to CPU, memory and energy", async () => {
    const user = userEvent.setup();
    const { history } = renderApp(RANGE_URL);
    await chartsReady();
    await user.click(await screen.findByRole("button", { name: "Isolate Google Chrome" }));

    await waitFor(() => expect(history.location.search).toContain("app=Google+Chrome"));
    await waitFor(() => {
      const apps = requestedTargets().filter((target) => target.kind === "app");
      expect(apps).toEqual(
        expect.arrayContaining(
          (["cpu", "memory", "energy"] as const).map((metric) => ({
            kind: "app",
            appGroup: "Google Chrome",
            metric,
          })),
        ),
      );
    });
    // Only those three charts grow a second series.
    await waitFor(() => {
      const withApp = liveCharts().filter((chart) =>
        JSON.stringify(chart.options.at(-1)).includes("avg:app:Google Chrome"),
      );
      expect(withApp).toHaveLength(3);
    });
    expect(screen.getByRole("button", { name: "Isolate Google Chrome" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Show all applications" }));
    await waitFor(() => expect(history.location.search).not.toContain("app="));
    expect(screen.getByRole("button", { name: "Isolate Google Chrome" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

describe("History: empty, loading and error states", () => {
  beforeEach(() => {
    resetIpc();
    resetCharts();
  });

  it("explains first launch when nothing has been recorded", async () => {
    commands.querySeries.mockResolvedValue(seriesResponse([]));
    renderApp(RANGE_URL);
    expect(await screen.findByText("No history in this range yet")).toBeInTheDocument();
    expect(screen.getByText(/Data is being collected/)).toBeInTheDocument();
    expect(await screen.findByText("No application usage in this range")).toBeInTheDocument();
    expect(charts).toHaveLength(0);
  });

  it("shows loading while the first series is read", async () => {
    commands.querySeries.mockReturnValue(new Promise(() => {}));
    commands.topConsumers.mockReturnValue(new Promise(() => {}));
    renderApp(RANGE_URL);
    expect(await screen.findByRole("status", { name: "Loading charts" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading the application breakdown" })).toBeVisible();
  });

  it("shows why the charts could not load", async () => {
    commands.querySeries.mockRejectedValue({ kind: "store", message: "database is locked" });
    commands.topConsumers.mockRejectedValue({ kind: "store", message: "query failed" });
    renderApp(RANGE_URL);
    expect(await screen.findByText("Could not load history")).toBeInTheDocument();
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((alert) => alert.textContent).join(" ")).toContain("database is locked");
    expect(alerts.map((alert) => alert.textContent).join(" ")).toContain("query failed");
  });

  it("marks a metric with no data, such as the battery of a desktop Mac, without failing", async () => {
    commands.querySeries.mockImplementation(async (request) =>
      request.target.kind === "system" && request.target.metric === "batteryPct"
        ? seriesResponse([])
        : seriesResponse([[request.fromMs ?? 0, 5, 9]]),
    );
    renderApp(RANGE_URL);
    expect(await screen.findByText("No data in this range")).toBeInTheDocument();
    await waitFor(() => expect(liveCharts()).toHaveLength(CHART_COUNT - 1));
  });
});
