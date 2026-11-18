import { HumanMessage } from "@langchain/core/messages";
import { describe, expect, it } from "vitest";
import { ScriptedChatModel } from "./scripted-model.ts";

const ask = [new HumanMessage("hi")];

describe("ScriptedChatModel", () => {
  it("plays replies in order, as text chunks and tool calls", async () => {
    const model = new ScriptedChatModel([
      { toolCalls: [{ name: "live_state", args: { a: 1 } }] },
      { text: "All quiet now.", usage: { inputTokens: 7, outputTokens: 3 } },
    ]).bindTools([{ name: "live_state" }]);

    const first = await model.invoke(ask);
    expect(first.tool_calls).toMatchObject([{ name: "live_state", args: { a: 1 } }]);

    const pieces: string[] = [];
    let usage: unknown;
    for await (const chunk of await model.stream(ask)) {
      pieces.push(String(chunk.content));
      usage = chunk.usage_metadata ?? usage;
    }
    expect(pieces.filter((piece) => piece !== "")).toEqual(["All ", "quiet ", "now."]);
    expect(usage).toMatchObject({ input_tokens: 7, output_tokens: 3 });
    expect(model.calls).toHaveLength(2);
    expect(model.calls[0]?.tools).toEqual(["live_state"]);
  });

  it("throws scripted errors and when the script runs out", async () => {
    const model = new ScriptedChatModel([{ error: new Error("401 invalid x-api-key") }]);
    await expect(model.invoke(ask)).rejects.toThrow("401");
    await expect(model.invoke(ask)).rejects.toThrow("no more replies");
  });

  it("stops when aborted during a delay", async () => {
    const model = new ScriptedChatModel([{ text: "late", delayMs: 5000 }]);
    const controller = new AbortController();
    const pending = model.invoke(ask, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow(/abort/i);
  });
});
