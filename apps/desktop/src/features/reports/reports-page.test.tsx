import type { Anomaly } from "@mac-agent/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentApi, agentState, resetAgent, SAMPLE_REPORT } from "../../../test/agent-mock.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { factDelta, factValue } from "./reports-view.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));
vi.mock(
  "@/lib/agent-client.ts",
  async () => (await import("../../../test/agent-mock.ts")).agentMock,
);
vi.mock(
  "@/lib/chart/echarts.ts",
  async () => (await import("../../../test/fake-echarts.ts")).echartsMock,
);

const ANOMALY: Anomaly = {
  id: "a1",
  kind: "sustainedCpu",
  subject: "rustc",
  severity: "critical",
  summary: "rustc has averaged 250% of a core for 10 minutes.",
  detail: { averagePct: 250 },
  startedAt: 1_800_000_000_000,
  lastSeenAt: 1_800_000_600_000,
  endedAt: 1_800_000_600_000,
  dismissed: false,
};

beforeEach(() => {
  resetIpc();
  resetAgent();
});

describe("reports", () => {
  it("explains what a report is when there are none, and generates one for the last 7 days", async () => {
    const user = userEvent.setup();
    renderApp("/reports");
    expect(await screen.findByText("No reports yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Generate for the last 7 days" }));
    await waitFor(() => expect(agentApi.generateReport).toHaveBeenCalledTimes(1));
    const range = agentApi.generateReport.mock.calls[0]?.[0];
    expect((range?.toMs ?? 0) - (range?.fromMs ?? 0)).toBe(7 * 86_400_000);
    expect(await screen.findByRole("article", { name: SAMPLE_REPORT.title })).toBeInTheDocument();
  });

  it("shows the narrative, charts from recorded data, figures with their change, and the cost", async () => {
    agentState.reports = [SAMPLE_REPORT];
    renderApp("/reports");
    const report = await screen.findByRole("article", { name: SAMPLE_REPORT.title });
    expect(within(report).getByText("4.3%", { selector: "strong" })).toBeInTheDocument();
    expect(
      await within(report).findByRole("img", { name: /CPU of the whole machine/ }),
    ).toBeInTheDocument();
    expect(commands.querySeries).toHaveBeenCalledWith(
      expect.objectContaining({ target: { kind: "system", metric: "cpuPct" } }),
    );
    const row = (label: string) => within(report).getByRole("row", { name: new RegExp(label) });
    expect(row("Average CPU of the whole machine")).toHaveTextContent("4.3%+1.2%");
    expect(row("Highest memory in use")).toHaveTextContent("1.5 GB−1.0 GB");
    expect(row("Application #1 by CPU")).toHaveTextContent("Google Chrome–");
    expect(within(report).getByText(/1,020 tokens · \$0\.0030/)).toBeInTheDocument();
  });

  it("labels a report written without a model", async () => {
    agentState.reports = [
      { ...SAMPLE_REPORT, writtenByModel: false, usage: { ...SAMPLE_REPORT.usage, modelCalls: 0 } },
    ];
    renderApp("/reports");
    expect(
      await screen.findByText(/No narrative: this report was produced without a language model/),
    ).toBeInTheDocument();
    expect(screen.getByText(/no model was used/)).toBeInTheDocument();
  });

  it("deletes a report from the library", async () => {
    agentState.reports = [SAMPLE_REPORT];
    const user = userEvent.setup();
    renderApp("/reports");
    await user.click(await screen.findByRole("button", { name: "Delete report" }));
    await waitFor(() => expect(agentApi.deleteReport).toHaveBeenCalledWith("report_0"));
    expect(await screen.findByText("No reports yet")).toBeInTheDocument();
  });

  it("keeps the weekly schedule off until the user turns it on", async () => {
    const user = userEvent.setup();
    renderApp("/reports");
    const toggle = await screen.findByRole("checkbox", {
      name: /Weekly report every Monday at 09:00/,
    });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(agentApi.saveReportSchedule).toHaveBeenCalledWith({
      enabled: true,
      weekday: 1,
      hour: 9,
    });
  });

  it("formats facts and their change by unit", () => {
    expect(factValue({ value: 5_400_000, unit: "duration" })).toBe("1h 30m");
    expect(factDelta({ id: "x", label: "x", value: 3, unit: "count", delta: -2 })).toBe("−2");
    expect(factDelta({ id: "x", label: "x", value: 3, unit: "count", delta: null })).toBe("–");
  });
});

describe("anomalies", () => {
  it("lists detected anomalies with severity in words, and says so when there are none", async () => {
    renderApp("/reports?view=anomalies");
    expect(await screen.findByText("Nothing unusual detected")).toBeInTheDocument();
  });

  it("dismisses an anomaly, which stays under the dismissed filter", async () => {
    agentState.anomalies = [ANOMALY];
    const user = userEvent.setup();
    renderApp("/reports?view=anomalies");
    const item = await screen.findByRole("listitem", { name: ANOMALY.summary });
    expect(within(item).getByText("Critical")).toBeInTheDocument();
    expect(within(item).getByText("Sustained CPU")).toBeInTheDocument();
    expect(within(item).getByText(/lasted 10m/)).toBeInTheDocument();

    await user.click(within(item).getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText("Nothing unusual detected")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Show dismissed" }));
    expect(await screen.findByText("Dismissed")).toBeInTheDocument();
  });

  it("mutes a kind", async () => {
    agentState.anomalies = [ANOMALY];
    const user = userEvent.setup();
    renderApp("/reports?view=anomalies");
    await user.click(await screen.findByRole("checkbox", { name: "Sustained CPU" }));
    expect(agentApi.muteAnomalyKinds).toHaveBeenCalledWith(["sustainedCpu"]);
    expect(await screen.findByText("This kind is muted")).toBeInTheDocument();
  });

  it("starts an investigation focused on the anomaly and opens it in Chat", async () => {
    agentState.anomalies = [ANOMALY];
    const user = userEvent.setup();
    const { history } = renderApp("/reports?view=anomalies");
    await user.click(await screen.findByRole("button", { name: "Investigate" }));
    await waitFor(() => expect(history.location.pathname).toBe("/chat"));
    const [thread, question, mode] = agentApi.startRun.mock.calls[0] ?? [];
    expect(thread).toBe("thread_1");
    expect(question).toContain("rustc has averaged 250% of a core for 10 minutes.");
    expect(mode).toBe("investigate");
    expect(history.location.search).toBe("?thread=thread_1");
  });
});
