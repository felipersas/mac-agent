import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";
import {
  type ModelRole,
  PROVIDER_DEFAULTS,
  type ProviderSettings,
  type ProviderStatus,
} from "@mac-agent/shared";
import { AgentError } from "../domain/errors.ts";
import type { ModelPort, ResolvedModel } from "../ports/index.ts";

/** Attempts after the first one, on 429, 5xx and network errors. */
const MAX_RETRIES = 2;
const MAX_OUTPUT_TOKENS = 8000;

export interface ModelSources {
  readonly settings: () => ProviderSettings | null;
  /** The API key of a provider, held in memory only. */
  readonly secret: (provider: string) => string | undefined;
}

/** Why the configured provider cannot be used, or null when it can. */
export function unusableReason(
  settings: ProviderSettings | null,
  secret: string | undefined,
): string | null {
  if (settings === null) {
    return "No model provider is configured yet.";
  }
  const { label } = PROVIDER_DEFAULTS[settings.provider];
  if (
    (settings.provider === "anthropic" || settings.provider === "openai") &&
    secret === undefined
  ) {
    return `No API key is stored for ${label}.`;
  }
  if (settings.provider === "openai-compatible" && settings.baseUrl === null) {
    return "The OpenAI-compatible endpoint needs a base URL.";
  }
  return null;
}

/** Builds the LangChain chat model for one provider and model name. */
export function buildChatModel(
  settings: ProviderSettings,
  model: string,
  secret: string | undefined,
): BaseChatModel {
  switch (settings.provider) {
    case "anthropic":
      return new ChatAnthropic({
        model,
        apiKey: secret ?? "",
        maxRetries: MAX_RETRIES,
        maxTokens: MAX_OUTPUT_TOKENS,
        streaming: true,
      });
    case "openai":
      return new ChatOpenAI({
        model,
        apiKey: secret ?? "",
        maxRetries: MAX_RETRIES,
        streamUsage: true,
      });
    case "openai-compatible":
      return new ChatOpenAI({
        model,
        // Local servers ignore the key, but the client requires one.
        apiKey: secret ?? "not-needed",
        maxRetries: MAX_RETRIES,
        streamUsage: true,
        configuration: { baseURL: settings.baseUrl ?? "" },
      });
    case "ollama":
      return new ChatOllama({
        model,
        baseUrl: settings.baseUrl ?? PROVIDER_DEFAULTS.ollama.baseUrl ?? "",
        maxRetries: MAX_RETRIES,
      });
  }
}

/**
 * `ModelPort` over LangChain chat models. Reads the provider settings and the
 * key each time, so switching provider or key applies to the next run.
 */
export function createLangchainModels(
  sources: ModelSources,
): ModelPort & { status(): ProviderStatus } {
  const cache = new Map<string, BaseChatModel>();
  return {
    get(role: ModelRole): ResolvedModel {
      const settings = sources.settings();
      const secret = settings === null ? undefined : sources.secret(settings.provider);
      const reason = unusableReason(settings, secret);
      if (settings === null || reason !== null) {
        throw new AgentError("unconfigured", `${reason} Open Settings > Provider to set one up.`);
      }
      const name = settings.models[role];
      const key = JSON.stringify([settings.provider, settings.baseUrl, name, secret]);
      let model = cache.get(key);
      if (model === undefined) {
        model = buildChatModel(settings, name, secret);
        cache.clear();
        cache.set(key, model);
      }
      return { model, provider: settings.provider, name };
    },
    status(): ProviderStatus {
      const settings = sources.settings();
      const reason = unusableReason(
        settings,
        settings === null ? undefined : sources.secret(settings.provider),
      );
      return { settings, usable: reason === null, reason };
    },
  };
}
