import { describe, expect, it } from "vitest";
import { buildAnswer, citedEvidence, uncitedMeasurements } from "./citations.ts";
import { estimateCost } from "./pricing.ts";

describe("citations", () => {
  it("finds single and grouped citations once each", () => {
    expect(citedEvidence("Chrome led [ev_2]. Also [ev_1, ev_2] and [ev_10].")).toEqual([
      "ev_2",
      "ev_1",
      "ev_10",
    ]);
    expect(citedEvidence("no brackets ev_3, [note]")).toEqual([]);
  });

  it("flags measurements in sentences without a citation", () => {
    const text = [
      "rustc averaged 133% of a core for 20 minutes [ev_1].",
      "Chrome used 3 GB at the time.",
      "- Memory pressure stayed normal at 15:00 on 2026-11-17",
      "- VS Code: 5.2 % CPU",
    ].join("\n");
    expect(uncitedMeasurements(text)).toEqual(["3 GB", "5.2 %"]);
  });

  it("marks citations of evidence that does not exist", () => {
    const answer = buildAnswer("Fine [ev_1], odd [ev_7].", 2, []);
    expect(answer.citations).toEqual([
      { evidenceId: "ev_1", known: true },
      { evidenceId: "ev_7", known: false },
    ]);
  });
});

describe("estimateCost", () => {
  it("prices known models and leaves others unknown", () => {
    expect(estimateCost("claude-sonnet-5-5", 1_000_000, 100_000)).toBeCloseTo(3);
    expect(estimateCost("claude-haiku-5-5", 10_000, 1000)).toBeCloseTo(0.0015);
    expect(estimateCost("qwen3:8b", 5000, 500)).toBeNull();
  });
});
