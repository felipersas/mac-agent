import { HumanMessage } from "@langchain/core/messages";
import {
  isLocalProvider,
  PROVIDER_DEFAULTS,
  type ProviderSettings,
  type ProviderTestResult,
} from "@mac-agent/shared";
import { buildChatModel, unusableReason } from "../adapters/langchain-model.ts";
import { toAgentError } from "../domain/errors.ts";

const PING_TOOL = {
  type: "function" as const,
  function: {
    name: "ping",
    description: "Reports that the connection works. Call it once.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
};

const TIMEOUT_MS = 30_000;

/**
 * Checks a provider configuration with one small request that also asks the
 * model to call a tool, since the agent is useless with a model that cannot.
 */
export async function testProvider(
  settings: ProviderSettings,
  secret: string | undefined,
): Promise<ProviderTestResult> {
  const reason = unusableReason(settings, secret);
  if (reason !== null) {
    return { ok: false, toolCalls: null, message: reason };
  }
  const { label } = PROVIDER_DEFAULTS[settings.provider];
  try {
    const model = buildChatModel(settings, settings.models.reasoning, secret);
    const bound = model.bindTools === undefined ? model : model.bindTools([PING_TOOL]);
    const reply = await bound.invoke(
      [new HumanMessage("Call the ping tool now to confirm the connection works.")],
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const toolCalls = (reply.tool_calls?.length ?? 0) > 0;
    return {
      ok: true,
      toolCalls,
      message: toolCalls
        ? `${label} answered with ${settings.models.reasoning} and can call tools.`
        : `${label} answered, but ${settings.models.reasoning} did not call a tool when asked. ` +
          "The agent relies on tool calls, so answers with this model will be poor. Pick a model that supports tools.",
    };
  } catch (error) {
    const failure = toAgentError(error);
    if (failure.code === "network" && isLocalProvider(settings.provider)) {
      const url = settings.baseUrl ?? PROVIDER_DEFAULTS.ollama.baseUrl;
      return {
        ok: false,
        toolCalls: null,
        message: `Ollama is not reachable at ${url}. Start it with "ollama serve" (or open the Ollama app) and try again.`,
      };
    }
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      toolCalls: null,
      message:
        failure.code === "internal" || failure.code === "provider"
          ? `${label}: ${detail}`
          : failure.message,
    };
  }
}
