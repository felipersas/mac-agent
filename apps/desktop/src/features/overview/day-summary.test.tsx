import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SeriesRequest } from "@/lib/ipc.ts";
import { charts, type FakeChart, resetCharts } from "../../../test/fake-echarts.ts";
import { DAY_MS, GIB, live, START, seriesResponse } from "../../../test/fixtures.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderWithQuery } from "../../../test/render-app.tsx";
import { DaySummary } from "./day-summary.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));
vi.mock("@/lib/chart/echarts.ts", () =>
  import("../../../test/fake-echarts.ts").then((module) => module.echartsMock),
);

const RANGE = { fromMs: START - DAY_MS, toMs: START };
const GAP = { start: START - 10 * 3_600_000, end: START - 7 * 3_600_000 };

interface Option {
  series: { id: string; data: [number, number | null][]; markArea?: unknown }[];
}

function option(chart: FakeChart | undefined): Option {
  return chart?.options.at(-1) as Option;
}

function metricOf(request: SeriesRequest): string {
  return request.target.kind === "system" ? request.target.metric : "other";
}

describe("DaySummary", () => {
  beforeEach(() => {
    resetIpc();
    resetCharts();
    commands.liveSnapshot.mockResolvedValue(live({ memTotal: 16 * GIB }));
  });

  it("charts CPU and memory as percentages and passes the sleep gap through", async () => {
    commands.querySeries.mockImplementation(async (request) =>
      metricOf(request) === "memUsed"
        ? seriesResponse([[START - 5 * 3_600_000, 8 * GIB, 12 * GIB]], [GAP])
        : seriesResponse([[START - 5 * 3_600_000, 25, 60]], [GAP]),
    );
    renderWithQuery(<DaySummary range={RANGE} />);
    await screen.findByRole("img", { name: /System CPU and memory/ });

    // 24 hours of both metrics were requested.
    const requests = commands.querySeries.mock.calls.map(([request]) => request);
    expect(requests.map(metricOf).sort()).toEqual(["cpuPct", "memUsed"]);
    expect(requests.every((r) => r.toMs === START && r.fromMs === START - DAY_MS)).toBe(true);

    await waitFor(() => expect(option(charts[0]).series.map((s) => s.id)).toContain("avg:memory"));
    const memory = option(charts[0]).series.find((series) => series.id === "avg:memory");
    // 8 GiB of 16 GiB installed is 50%.
    expect(memory?.data).toContainEqual([START - 5 * 3_600_000, 50]);

    // The gap is a marked area, and the line breaks at its start instead of dropping to zero.
    const cpu = option(charts[0]).series.find((series) => series.id === "avg:cpu");
    expect(JSON.stringify(cpu?.markArea)).toContain(`"xAxis":${GAP.start}`);
    expect(JSON.stringify(cpu?.markArea)).toContain("Asleep");
    expect(cpu?.data).toContainEqual([GAP.start, null]);
    expect(cpu?.data.some(([, value]) => value === 0)).toBe(false);
  });

  it("explains an empty history, a loading chart and an error", async () => {
    commands.querySeries.mockResolvedValue(seriesResponse([]));
    const empty = renderWithQuery(<DaySummary range={RANGE} />);
    expect(await screen.findByText("No history yet")).toBeInTheDocument();
    empty.unmount();

    commands.querySeries.mockReturnValue(new Promise(() => {}));
    const loading = renderWithQuery(<DaySummary range={RANGE} />);
    expect(screen.getByRole("status", { name: "Loading the 24-hour summary" })).toBeInTheDocument();
    loading.unmount();

    commands.querySeries.mockRejectedValue({ kind: "store", message: "read failed" });
    renderWithQuery(<DaySummary range={RANGE} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("read failed");
  });
});
