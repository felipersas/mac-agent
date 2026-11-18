import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetCharts } from "../../test/fake-echarts.ts";
import { resetIpc } from "../../test/ipc-mock.ts";
import { renderApp } from "../../test/render-app.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../test/ipc-mock.ts")).ipcMock,
}));
vi.mock("@/lib/agent-client.ts", async () => (await import("../../test/agent-mock.ts")).agentMock);
vi.mock("@/lib/chart/echarts.ts", () =>
  import("../../test/fake-echarts.ts").then((module) => module.echartsMock),
);

function nav() {
  return within(screen.getByRole("navigation", { name: "Sections" }));
}

describe("navigation", () => {
  beforeEach(() => {
    resetIpc();
    resetCharts();
  });

  it("switches sections and marks the current one", async () => {
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByRole("navigation", { name: "Sections" });
    expect(await nav().findByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(nav().getByRole("link", { name: "History" })).not.toHaveAttribute("aria-current");

    await user.click(nav().getByRole("link", { name: "History" }));

    expect(await screen.findByRole("heading", { name: "History" })).toBeInTheDocument();
    expect(nav().getByRole("link", { name: "History" })).toHaveAttribute("aria-current", "page");
    expect(nav().getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });

  it.each([
    ["/reports", "Reports"],
    ["/actions", "Actions"],
  ])("%s explains that the section is not available yet", async (path, title) => {
    renderApp(path);
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText(`${title} is not available yet`)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("jumps to a section and to a range preset with the keyboard", async () => {
    const user = userEvent.setup();
    const { history } = renderApp("/");
    await screen.findByRole("heading", { name: "Overview" });

    await user.keyboard("{Meta>}2{/Meta}");
    expect(await screen.findByRole("heading", { name: "History" })).toBeInTheDocument();

    await user.keyboard("{Alt>}3{/Alt}");
    await waitFor(() => expect(history.location.search).toContain("preset=7d"));
  });
});

describe("command palette", () => {
  beforeEach(() => {
    resetIpc();
    resetCharts();
  });

  it("typing 'hist' offers History and Enter navigates to it", async () => {
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByRole("heading", { name: "Overview" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.keyboard("hist");
    expect(await screen.findByRole("option", { name: /History/ })).toBeInTheDocument();
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("heading", { name: "History" })).toBeInTheDocument();
    expect(nav().getByRole("link", { name: "History" })).toHaveAttribute("aria-current", "page");
  });
});
