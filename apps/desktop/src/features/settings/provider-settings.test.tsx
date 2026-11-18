import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ANTHROPIC, agentApi, agentState, resetAgent } from "../../../test/agent-mock.ts";
import { commands, resetIpc } from "../../../test/ipc-mock.ts";
import { renderWithQuery } from "../../../test/render-app.tsx";
import { ProviderSettings } from "./provider-settings.tsx";

vi.mock("@/lib/ipc.ts", async (original) => ({
  ...(await original<object>()),
  ...(await import("../../../test/ipc-mock.ts")).ipcMock,
}));
vi.mock(
  "@/lib/agent-client.ts",
  async () => (await import("../../../test/agent-mock.ts")).agentMock,
);

const KEY = "sk-ant-api03-abcdefghijklmnop-9f2c";

beforeEach(() => {
  resetIpc();
  resetAgent();
});

describe("provider settings", () => {
  it("populates both roles with the provider's defaults when a key is added", async () => {
    const user = userEvent.setup();
    renderWithQuery(<ProviderSettings />);
    expect(await screen.findByLabelText("Reasoning model")).toHaveValue("claude-sonnet-5-5");
    expect(screen.getByLabelText("Fast model")).toHaveValue("claude-haiku-5-5");
    expect(screen.getByText("Not configured")).toBeInTheDocument();

    await user.type(screen.getByLabelText("API key"), KEY);
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(commands.setProviderKey).toHaveBeenCalledWith("anthropic", KEY));
    expect(agentApi.saveProvider).toHaveBeenCalledWith(ANTHROPIC.settings);
    // The key goes to the Keychain command only: never to the agent's settings.
    expect(JSON.stringify(agentApi.saveProvider.mock.calls)).not.toContain(KEY);
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(await screen.findByText("In use: Anthropic")).toBeInTheDocument();
  });

  it("shows a saved key only in masked form and can remove it", async () => {
    agentState.provider = ANTHROPIC;
    commands.providerKeyStatus.mockResolvedValue([
      { provider: "anthropic", present: true, masked: "sk-a…9f2c" },
    ]);
    const user = userEvent.setup();
    const { container } = renderWithQuery(<ProviderSettings />);
    expect(await screen.findByText(/Stored in the macOS Keychain: sk-a…9f2c/)).toBeInTheDocument();
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(screen.getByLabelText("API key")).toHaveAttribute("type", "password");
    expect(container.innerHTML).not.toContain("abcdefghijklmnop");

    await user.click(screen.getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(commands.deleteProviderKey).toHaveBeenCalledWith("anthropic"));
  });

  it("states where data goes for a hosted provider and for the local runtime", async () => {
    const user = userEvent.setup();
    renderWithQuery(<ProviderSettings />);
    expect(await screen.findByTestId("destination")).toHaveTextContent(
      /redacted summaries of this Mac's usage are sent to Anthropic/,
    );
    await user.click(screen.getByRole("radio", { name: "Ollama (local)" }));
    expect(screen.getByTestId("destination")).toHaveTextContent("No data leaves this Mac");
    // A local model takes no key, and its defaults are filled in.
    expect(screen.queryByLabelText("API key")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Base URL")).toHaveValue("http://127.0.0.1:11434");
    expect(screen.getByLabelText("Reasoning model")).toHaveValue("qwen3:14b");
  });

  it("switches provider and keeps the saved values of the one in use", async () => {
    agentState.provider = {
      ...ANTHROPIC,
      settings: {
        provider: "anthropic",
        baseUrl: null,
        models: { fast: "claude-haiku-5-5", reasoning: "claude-opus-5-5" },
      },
    };
    const user = userEvent.setup();
    renderWithQuery(<ProviderSettings />);
    expect(await screen.findByLabelText("Reasoning model")).toHaveValue("claude-opus-5-5");
    await user.click(screen.getByRole("radio", { name: "Ollama (local)" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(agentApi.saveProvider).toHaveBeenCalledWith(
        expect.objectContaining({ provider: "ollama" }),
      ),
    );
    expect(await screen.findByText("In use: Ollama (local)")).toBeInTheDocument();
    // Anthropic is no longer the saved provider, so it starts from its defaults.
    await user.click(screen.getByRole("radio", { name: "Anthropic" }));
    expect(screen.getByLabelText("Reasoning model")).toHaveValue("claude-sonnet-5-5");
  });

  it("shows a clear reason when the test fails with an invalid key", async () => {
    agentApi.testProvider.mockResolvedValueOnce({
      ok: false,
      toolCalls: null,
      message: "The provider rejected the API key. Check the key in Settings > Provider.",
    });
    const user = userEvent.setup();
    renderWithQuery(<ProviderSettings />);
    await user.click(await screen.findByRole("button", { name: "Test connection" }));
    const result = await screen.findByTestId("test-result");
    expect(result).toHaveTextContent("The provider rejected the API key");
    expect(result.querySelector("[data-severity]")).toHaveAttribute("data-severity", "crit");
    // A failed test marks nothing as usable.
    expect(screen.getByText("Not configured")).toBeInTheDocument();
    expect(agentApi.saveProvider).not.toHaveBeenCalled();
  });

  it("explains how to start the local runtime, and warns about a model without tools", async () => {
    agentApi.testProvider
      .mockResolvedValueOnce({
        ok: false,
        toolCalls: null,
        message:
          'Ollama is not reachable at http://127.0.0.1:11434. Start it with "ollama serve" (or open the Ollama app) and try again.',
      })
      .mockResolvedValueOnce({
        ok: true,
        toolCalls: false,
        message: "Ollama answered, but qwen3:14b did not call a tool when asked.",
      });
    const user = userEvent.setup();
    renderWithQuery(<ProviderSettings />);
    await user.click(await screen.findByRole("radio", { name: "Ollama (local)" }));
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByTestId("test-result")).toHaveTextContent(
      /not reachable.*ollama serve/,
    );
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() =>
      expect(screen.getByTestId("test-result")).toHaveTextContent("did not call a tool"),
    );
    expect(screen.getByTestId("test-result").querySelector("[data-severity]")).toHaveAttribute(
      "data-severity",
      "warn",
    );
  });

  it("says so when the agent is unavailable", async () => {
    agentApi.providerStatus.mockRejectedValueOnce(new Error("the agent is not ready"));
    renderWithQuery(<ProviderSettings />);
    expect(await screen.findByText("The agent is not available")).toBeInTheDocument();
  });
});
