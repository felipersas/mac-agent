import type { Exchange, RunSummary } from "@mac-agent/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ANTHROPIC, agentApi, agentState, resetAgent } from "../../../test/agent-mock.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderApp } from "../../../test/render-app.tsx";
import {
  ANSWER,
  INVESTIGATION_BODIES,
  INVESTIGATION_RESULT,
  RUN_BODIES,
  runEvents,
} from "../../../test/run-fixtures.ts";
import { useChatStore } from "./store.ts";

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

const THREAD = { id: "t1", title: "Slow Tuesday", createdAt: 1, updatedAt: 2 };
const QUESTION = "Why was my Mac slow yesterday at 3pm?";

function run(id: string, status: RunSummary["status"], input = QUESTION): RunSummary {
  return {
    id,
    threadId: "t1",
    input,
    mode: "chat",
    status,
    startedAt: 1000,
    finishedAt: status === "running" ? null : 4000,
    totals: { inputTokens: 1200, outputTokens: 34, costUsd: 0.0042, modelCalls: 3 },
  };
}

function exchange(patch: Partial<Exchange> & { run: RunSummary }): Exchange {
  return { answer: null, failure: null, budgetExhausted: null, investigation: null, ...patch };
}

function setup(exchanges: Exchange[] = []) {
  agentState.provider = ANTHROPIC;
  agentState.threads = [THREAD];
  agentState.exchanges = { t1: exchanges };
}

beforeEach(() => {
  resetIpc();
  resetAgent();
  useChatStore.setState({ runs: {}, tracedRunId: null, focusedEvidence: null });
});

describe("conversations", () => {
  it("creates, renames and deletes conversations", async () => {
    agentState.provider = ANTHROPIC;
    const user = userEvent.setup();
    renderApp("/chat");
    await user.click(await screen.findByRole("button", { name: "New conversation" }));
    const list = screen.getByRole("navigation", { name: "Conversations" });
    expect(
      await within(list).findByRole("button", { name: "New conversation", current: true }),
    ).toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: "Rename New conversation" }));
    const name = screen.getByLabelText("Conversation name");
    await user.clear(name);
    await user.type(name, "Battery drain{Enter}");
    expect(agentApi.renameThread).toHaveBeenCalledWith("thread_1", "Battery drain");
    expect(await within(list).findByText("Battery drain")).toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: "Delete Battery drain" }));
    await waitFor(() => expect(agentApi.deleteThread).toHaveBeenCalledWith("thread_1"));
    expect(await screen.findByText("No conversations yet")).toBeInTheDocument();
  });

  it("offers example questions in an empty conversation and sends the chosen one", async () => {
    setup();
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    const example = await screen.findByRole("button", {
      name: "Why was my Mac slow in the last hour?",
    });
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(3);
    await user.click(example);
    expect(agentApi.startRun).toHaveBeenCalledWith("t1", "Why was my Mac slow in the last hour?");
  });

  it("says where messages go, and sends what the user typed", async () => {
    setup();
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    expect(
      await screen.findByText("Your messages are sent to Anthropic as you type them."),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("Message"), "what is heavy?{Enter}");
    expect(agentApi.startRun).toHaveBeenCalledWith("t1", "what is heavy?");
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("explains that a model is needed and links to provider settings when none is configured", async () => {
    agentState.threads = [THREAD];
    const { history } = renderApp("/chat?thread=t1");
    expect(await screen.findByText("The agent needs a model")).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toBeDisabled();
    await userEvent.setup().click(screen.getByRole("link", { name: "Open provider settings" }));
    expect(history.location.pathname).toBe("/settings");
  });
});

describe("answers", () => {
  it("renders a past answer as markdown, with usage on demand", async () => {
    setup([exchange({ run: run("r1", "finished"), answer: ANSWER })]);
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    expect(await screen.findByText("rustc")).toHaveProperty("tagName", "STRONG");
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    expect(screen.queryByText(/tokens/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Usage" }));
    expect(screen.getByText("1,234 tokens · $0.0042")).toBeInTheDocument();
  });

  it("streams an answer in progress and lets the user stop it", async () => {
    setup([exchange({ run: run("r1", "running") })]);
    // Everything up to the second chunk of the final text.
    agentState.events = { r1: runEvents("r1").slice(0, 16) };
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    expect(await screen.findByText(/averaged 133% of one core/)).toBeInTheDocument();
    expect(screen.queryByText("Let me check.")).not.toBeInTheDocument();
    expect(screen.getByText("Thinking…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(agentApi.cancelRun).toHaveBeenCalledWith("r1");
  });

  it("keeps the partial answer visible and marked as stopped", async () => {
    setup([exchange({ run: run("r1", "cancelled") })]);
    const cancelled = [...RUN_BODIES.slice(0, 16), { type: "run.cancelled" as const }];
    useChatStore.setState({
      runs: {},
      tracedRunId: null,
      focusedEvidence: null,
    });
    for (const event of runEvents("r1", cancelled)) {
      useChatStore.getState().applyEvent(event);
    }
    renderApp("/chat?thread=t1");
    expect(await screen.findByText(/averaged 133% of one core/)).toBeInTheDocument();
    expect(screen.getByText("Stopped")).toBeInTheDocument();
  });

  it("marks a budget-limited answer as incomplete and continues on request", async () => {
    setup([exchange({ run: run("r1", "finished"), answer: ANSWER, budgetExhausted: "toolCalls" })]);
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    expect(
      await screen.findByText(/Incomplete: a limit for one answer was reached/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(agentApi.startRun).toHaveBeenCalledWith("t1", "Continue from where you left off.");
  });

  it("explains a failure and offers the relevant next step", async () => {
    setup([
      exchange({
        run: run("r1", "failed"),
        failure: { code: "auth", message: "The provider rejected the API key." },
      }),
      exchange({
        run: run("r2", "failed", "second"),
        failure: { code: "network", message: "Could not reach the model provider." },
      }),
    ]);
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    const alerts = await screen.findAllByRole("alert");
    expect(alerts[0]).toHaveTextContent("The provider rejected the API key.");
    expect(
      within(alerts[0] as HTMLElement).getByRole("link", { name: "Open provider settings" }),
    ).toBeInTheDocument();
    await user.click(within(alerts[1] as HTMLElement).getByRole("button", { name: "Try again" }));
    expect(agentApi.startRun).toHaveBeenCalledWith("t1", "second");
  });

  it("shows an inline chart drawn from recorded data and opens its range in History", async () => {
    const chart = {
      id: "c1",
      title: "rustc CPU yesterday",
      metric: "cpu" as const,
      application: "rustc",
      fromMs: 1_800_000_000_000,
      toMs: 1_800_003_600_000,
    };
    setup([exchange({ run: run("r1", "finished"), answer: { ...ANSWER, charts: [chart] } })]);
    const user = userEvent.setup();
    const { history } = renderApp("/chat?thread=t1");
    expect(await screen.findByRole("img", { name: /rustc CPU yesterday/ })).toBeInTheDocument();
    expect(commands.querySeries).toHaveBeenCalledWith({
      target: { kind: "app", appGroup: "rustc", metric: "cpu" },
      fromMs: chart.fromMs,
      toMs: chart.toMs,
    });
    await user.click(screen.getByRole("link", { name: "Open in History" }));
    expect(history.location.pathname).toBe("/history");
    expect(history.location.search).toBe(`?from=${chart.fromMs}&to=${chart.toMs}`);
  });
});

describe("investigations", () => {
  it("starts an investigation from the composer", async () => {
    setup();
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    await user.type(await screen.findByLabelText("Message"), "why was it slow?");
    await user.click(screen.getByRole("button", { name: "Investigate" }));
    expect(agentApi.startRun).toHaveBeenCalledWith("t1", "why was it slow?", "investigate");
  });

  it("shows a saved investigation: plan, findings, what was ruled out, and advice", async () => {
    const answer = {
      ...ANSWER,
      text: INVESTIGATION_RESULT.conclusion.summary,
      citations: [{ evidenceId: "ev_1", known: true }],
    };
    setup([
      exchange({
        run: { ...run("r1", "finished"), mode: "investigate" },
        answer,
        investigation: INVESTIGATION_RESULT,
      }),
    ]);
    agentState.events = { r1: runEvents("r1", INVESTIGATION_BODIES) };
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    const view = await screen.findByRole("region", { name: "Investigation" });
    expect(within(view).getByText("Likely cause: rustc (high confidence)")).toBeInTheDocument();
    const aspects = within(view).getByRole("list", { name: "Aspects examined" });
    expect(within(aspects).getByText("memory (could not be examined)")).toBeInTheDocument();
    expect(within(view).getByText("rustc averaged 133% of a core.")).toBeInTheDocument();
    expect(within(view).getByText("Google Chrome")).toBeInTheDocument();
    expect(
      within(view).getByText("What you could do (nothing is done for you)"),
    ).toBeInTheDocument();
    expect(within(view).getByText("Limit build parallelism")).toBeInTheDocument();

    // Evidence in the findings table opens the tool result, in its branch's lane.
    await user.click(within(view).getByRole("button", { name: "Evidence 1" }));
    const panel = await screen.findByRole("complementary", { name: "Run steps" });
    const lane = await within(panel).findByRole("region", { name: "Branch: cpu" });
    expect(within(lane).getByText("top_consumers")).toBeInTheDocument();
    expect(within(panel).getByRole("region", { name: "Branch: memory" })).toBeInTheDocument();
  });
});

describe("trace panel", () => {
  const past = () => {
    setup([exchange({ run: run("r1", "finished"), answer: ANSWER })]);
    agentState.events = { r1: runEvents("r1") };
  };

  it("opens the cited tool result from a citation chip", async () => {
    past();
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    await user.click(await screen.findByRole("button", { name: "1" }));
    const panel = await screen.findByRole("complementary", { name: "Run steps" });
    const cited = await waitFor(() => {
      const card = panel.querySelector('[data-evidence="ev_1"]');
      expect(card).not.toBeNull();
      return card as HTMLDetailsElement;
    });
    expect(cited.open).toBe(true);
    expect(cited).toHaveTextContent("top_consumers");
    expect(cited).toHaveTextContent('"average": 133.3');
    expect((panel.querySelector('[data-evidence="ev_2"]') as HTMLDetailsElement).open).toBe(false);
  });

  it("shows the steps, tool calls and usage of a past run", async () => {
    past();
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    await user.click(await screen.findByRole("button", { name: "Show steps" }));
    const panel = await screen.findByRole("complementary", { name: "Run steps" });
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(5));
    expect(
      within(panel)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(
      ["Prepare1s", "Model1s", "Tools0s", "Model1s", "Finalize0s"].map((text) =>
        expect.stringContaining(text.replace(/\d+s$/, "")),
      ),
    );
    expect(within(panel).getByText("process_history")).toBeInTheDocument();
    expect(within(panel).getByText("no result")).toBeInTheDocument();
    expect(within(panel).getByText("400 / 40")).toBeInTheDocument();
    expect(within(panel).queryByRole("listitem", { current: "step" })).not.toBeInTheDocument();
  });

  it("highlights the current step of a run in progress", async () => {
    setup([exchange({ run: run("r1", "running") })]);
    agentState.events = { r1: runEvents("r1").slice(0, 9) };
    useChatStore.setState({ tracedRunId: "r1" });
    renderApp("/chat?thread=t1");
    const panel = await screen.findByRole("complementary", { name: "Run steps" });
    const current = await within(panel).findByRole("listitem", { current: "step" });
    expect(current).toHaveTextContent("Tools");
    expect(within(current).getByText("running…")).toBeInTheDocument();
    expect(within(panel).getByText("top_consumers")).toBeInTheDocument();
  });

  it("shows exactly what was sent to the model", async () => {
    past();
    agentState.detail = {
      ...run("r1", "finished"),
      modelCalls: [
        {
          id: "call_1",
          ts: 1,
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          usage: null,
          payload: { messages: [{ role: "tool", content: "/Users/<user_1>/Library" }] },
        },
      ],
    };
    const user = userEvent.setup();
    renderApp("/chat?thread=t1");
    await user.click(await screen.findByRole("button", { name: "Show steps" }));
    await user.click(await screen.findByRole("button", { name: "Inspect what was sent" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      await within(dialog).findByText(/Request 1 · anthropic · claude-sonnet-5-5/),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent("/Users/<user_1>/Library");
    expect(agentApi.runDetail).toHaveBeenCalledWith("r1");
  });
});
