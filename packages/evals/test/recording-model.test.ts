import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HumanMessage } from "@langchain/core/messages";
import { type ModelPort, ScriptedChatModel } from "@mac-agent/agent/eval-kit";
import { describe, expect, it } from "vitest";
import { RecordingStore, recordingModelPort, requestKey } from "../src/recording-model.ts";
import { chatGraph, runSuite } from "../src/runner.ts";
import { inlineScenario } from "./helpers.ts";

const REPLY = {
  text: "Acme Build is pinning the CPU from 14:00 to 16:00 on 2026-11-18.",
  usage: { inputTokens: 1200, outputTokens: 80 },
};

function tempFile(): string {
  return join(mkdtempSync(join(tmpdir(), "evals-recordings-")), "replies.jsonl");
}

function portOf(model: ScriptedChatModel): ModelPort {
  return { get: () => ({ model, provider: "scripted", name: "scripted-1" }) };
}

describe("requestKey", () => {
  it("is stable for the same request and changes with the messages or tools", () => {
    const messages = [new HumanMessage("hello")];
    const key = requestKey("m", messages, ["top_consumers"]);
    expect(requestKey("m", messages, ["top_consumers"])).toBe(key);
    expect(requestKey("m", [new HumanMessage("hello!")], ["top_consumers"])).not.toBe(key);
    expect(requestKey("m", messages, ["disk_usage"])).not.toBe(key);
    expect(requestKey("other", messages, ["top_consumers"])).not.toBe(key);
  });
});

describe("record then replay", () => {
  it("replays identical answers without calling the underlying model", async () => {
    const file = tempFile();
    const scenario = inlineScenario();

    const real = new ScriptedChatModel([REPLY]);
    const recordStore = new RecordingStore(file, "record");
    const recorded = await runSuite({
      scenarios: [scenario],
      graph: chatGraph,
      trials: 1,
      modelFor: () => recordingModelPort(portOf(real), recordStore),
    });
    recordStore.save();
    expect(real.calls).toHaveLength(1);

    const offline = new ScriptedChatModel([]);
    const replayed = await runSuite({
      scenarios: [scenario],
      graph: chatGraph,
      trials: 1,
      modelFor: () => recordingModelPort(portOf(offline), new RecordingStore(file, "replay")),
    });
    expect(replayed[0]?.output.error).toBeUndefined();
    expect(replayed[0]?.output.answer?.text).toBe(recorded[0]?.output.answer?.text);
    expect(offline.calls).toHaveLength(0);
  });

  it("a changed question makes the recording stale, with a re-record hint", async () => {
    const file = tempFile();
    const scenario = inlineScenario();
    const recordStore = new RecordingStore(file, "record");
    await runSuite({
      scenarios: [scenario],
      graph: chatGraph,
      trials: 1,
      modelFor: () => recordingModelPort(portOf(new ScriptedChatModel([REPLY])), recordStore),
    });
    recordStore.save();

    const changed = { ...scenario, question: `${scenario.question} Be brief.` };
    const replayed = await runSuite({
      scenarios: [changed],
      graph: chatGraph,
      trials: 1,
      modelFor: () =>
        recordingModelPort(portOf(new ScriptedChatModel([])), new RecordingStore(file, "replay")),
    });
    expect(replayed[0]?.output.error).toMatch(/Recording is stale/);
    expect(replayed[0]?.output.error).toMatch(/pnpm eval --mode record/);
  });

  it("the record pass reports token totals", async () => {
    const file = tempFile();
    const recordStore = new RecordingStore(file, "record");
    const [record] = await runSuite({
      scenarios: [inlineScenario()],
      graph: chatGraph,
      trials: 1,
      modelFor: () => recordingModelPort(portOf(new ScriptedChatModel([REPLY])), recordStore),
    });
    expect(record?.output.usage.inputTokens).toBe(1200);
    expect(record?.output.usage.outputTokens).toBe(80);
    expect(recordStore.size).toBe(1);
  });
});
