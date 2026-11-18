import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { HumanMessage } from "@langchain/core/messages";
import type { ProviderSettings } from "@mac-agent/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createLangchainModels } from "../src/adapters/langchain-model.ts";
import { toAgentError } from "../src/domain/errors.ts";
import { testProvider } from "../src/server/provider-test.ts";

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

type Reply = { status: number; body: unknown };

/** A stand-in for an OpenAI-compatible provider. */
async function provider(reply: (hit: number, auth: string | undefined) => Reply) {
  let hits = 0;
  server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      hits += 1;
      const { status, body } = reply(hits, request.headers.authorization);
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    });
  });
  const listening = server;
  const port = await new Promise<number>((resolve) => {
    listening.listen(0, "127.0.0.1", () => resolve((listening.address() as AddressInfo).port));
  });
  const settings: ProviderSettings = {
    provider: "openai-compatible",
    baseUrl: `http://127.0.0.1:${port}/v1`,
    models: { fast: "small", reasoning: "big" },
  };
  return { settings, hits: () => hits };
}

const completion = (message: Record<string, unknown>): Reply => ({
  status: 200,
  body: {
    id: "c1",
    object: "chat.completion",
    created: 1,
    model: "big",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: { role: "assistant", content: null, ...message },
      },
    ],
    usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
  },
});
const error = (status: number, message: string): Reply => ({
  status,
  body: { error: { message, type: "error", code: String(status) } },
});
const PING = {
  tool_calls: [{ id: "t1", type: "function", function: { name: "ping", arguments: "{}" } }],
};

const ask = [new HumanMessage("hi")];

describe("langchain model adapter", () => {
  it("uses the configured model per role and sends the key from memory", async () => {
    let seen: string | undefined;
    const { settings } = await provider((_hit, auth) => {
      seen = auth;
      return completion({ content: "hello" });
    });
    const models = createLangchainModels({
      settings: () => settings,
      secret: () => "key-from-keychain",
    });
    const resolved = models.get("reasoning");
    expect(resolved).toMatchObject({ provider: "openai-compatible", name: "big" });
    expect(models.get("fast").name).toBe("small");
    const reply = await resolved.model.invoke(ask);
    expect(reply.content).toBe("hello");
    expect(seen).toBe("Bearer key-from-keychain");
    expect(models.status()).toMatchObject({ usable: true, reason: null });
  });

  it("fails as unconfigured without settings or without a required key", () => {
    const none = createLangchainModels({ settings: () => null, secret: () => undefined });
    expect(() => none.get("fast")).toThrow(
      /No model provider is configured yet\. Open Settings > Provider/,
    );
    const keyless = createLangchainModels({
      settings: () => ({
        provider: "anthropic",
        baseUrl: null,
        models: { fast: "a", reasoning: "b" },
      }),
      secret: () => undefined,
    });
    expect(() => keyless.get("fast")).toThrow(/No API key is stored for Anthropic/);
    expect(keyless.status()).toMatchObject({ usable: false });
  });

  it("applies a provider or key change to the next call", () => {
    let settings: ProviderSettings = {
      provider: "ollama",
      baseUrl: null,
      models: { fast: "a", reasoning: "b" },
    };
    const models = createLangchainModels({ settings: () => settings, secret: () => "k" });
    const first = models.get("reasoning");
    expect(models.get("reasoning").model).toBe(first.model);
    settings = { provider: "openai", baseUrl: null, models: { fast: "c", reasoning: "d" } };
    expect(models.get("reasoning")).toMatchObject({ provider: "openai", name: "d" });
  });

  it("does not retry an authentication error and classifies it", async () => {
    const { settings, hits } = await provider(() => error(401, "Incorrect API key provided"));
    const { model } = createLangchainModels({ settings: () => settings, secret: () => "bad" }).get(
      "reasoning",
    );
    const failure = await model.invoke(ask).catch(toAgentError);
    expect(failure).toMatchObject({ code: "auth" });
    expect(hits()).toBe(1);
  });

  it("classifies a rate limit and never retries it more than twice", async () => {
    const { settings, hits } = await provider(() => error(429, "Rate limit reached"));
    const { model } = createLangchainModels({ settings: () => settings, secret: () => "k" }).get(
      "reasoning",
    );
    const failure = await model.invoke(ask).catch(toAgentError);
    expect(failure).toMatchObject({ code: "rateLimited" });
    // LangChain's OpenAI client gives up on 429 at once; other clients may retry.
    expect(hits()).toBeLessThanOrEqual(3);
  }, 30_000);

  it("recovers when a retry succeeds", async () => {
    const { settings, hits } = await provider((hit) =>
      hit === 1 ? error(503, "overloaded") : completion({ content: "ok" }),
    );
    const { model } = createLangchainModels({ settings: () => settings, secret: () => "k" }).get(
      "reasoning",
    );
    expect((await model.invoke(ask)).content).toBe("ok");
    expect(hits()).toBe(2);
  }, 30_000);

  it("classifies an unreachable provider as a network failure", async () => {
    const settings: ProviderSettings = {
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:9/v1",
      models: { fast: "a", reasoning: "b" },
    };
    const { model } = createLangchainModels({ settings: () => settings, secret: () => "k" }).get(
      "reasoning",
    );
    const failure = await model.invoke(ask).catch(toAgentError);
    expect(failure).toMatchObject({ code: "network" });
  }, 30_000);
});

describe("provider test", () => {
  it("passes when the model answers with a tool call", async () => {
    const { settings } = await provider(() => completion(PING));
    expect(await testProvider(settings, "k")).toMatchObject({ ok: true, toolCalls: true });
  });

  it("warns when the model answers but cannot call tools", async () => {
    const { settings } = await provider(() => completion({ content: "pong" }));
    const result = await testProvider(settings, "k");
    expect(result).toMatchObject({ ok: true, toolCalls: false });
    expect(result.message).toMatch(/did not call a tool/);
  });

  it("explains an invalid key", async () => {
    const { settings } = await provider(() => error(401, "Incorrect API key provided"));
    const result = await testProvider(settings, "bad");
    expect(result).toMatchObject({ ok: false, toolCalls: null });
    expect(result.message).toMatch(/rejected the API key/);
  });

  it("explains how to start the local runtime when it is not running", async () => {
    const result = await testProvider(
      { provider: "ollama", baseUrl: "http://127.0.0.1:9", models: { fast: "a", reasoning: "b" } },
      undefined,
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(
      /Ollama is not reachable at http:\/\/127\.0\.0\.1:9.*ollama serve/,
    );
  }, 30_000);

  it("refuses an incomplete configuration without calling anything", async () => {
    const result = await testProvider(
      { provider: "anthropic", baseUrl: null, models: { fast: "a", reasoning: "b" } },
      undefined,
    );
    expect(result).toEqual({
      ok: false,
      toolCalls: null,
      message: "No API key is stored for Anthropic.",
    });
  });
});
