import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { DAY_MS, HISTORY_START_MS, parseScenario, parseTime } from "../src/scenario.ts";

const VALID = `
id: memory-leak-demo
seed: 42
history: { days: 3, profile: developer-laptop }
faults:
  - type: memory_leak
    app: Acme Chat
    start: "day3 14:00"
    duration: 3h
    rate_mb_per_min: 25
distractors:
  - type: heavy_but_expected
    app: Docker Desktop
question: "Why did my Mac get slow this afternoon?"
expect:
  culprit: ["Acme Chat"]
  window: { start: "day3 14:00", end: "day3 17:00", min_overlap: 0.5 }
  must_mention: [memory]
  must_not_blame: ["Docker Desktop"]
`;

function without(key: string): unknown {
  const raw = parse(VALID) as Record<string, unknown>;
  delete raw[key];
  return raw;
}

describe("scenario schema", () => {
  it("accepts a valid file and resolves its times in UTC", () => {
    const scenario = parseScenario("demo.yaml", parse(VALID));
    expect(scenario.id).toBe("memory-leak-demo");
    expect(scenario.culprit).toEqual(["Acme Chat"]);
    expect(scenario.window?.fromMs).toBe(parseTime("day3 14:00"));
    expect(scenario.window?.toMs).toBe(parseTime("day3 17:00"));
    expect(scenario.startMs).toBe(HISTORY_START_MS);
    expect(scenario.nowMs).toBe(HISTORY_START_MS + 3 * DAY_MS);
    expect(scenario.healthy).toBe(false);
  });

  it.each(["id", "seed", "history", "question", "expect"])(
    "names the file and the field when %s is missing",
    (key) => {
      expect(() => parseScenario("demo.yaml", without(key))).toThrow(
        new RegExp(`demo\\.yaml: ${key}`),
      );
    },
  );

  it("rejects an unknown key rather than dropping it", () => {
    const raw = parse(VALID) as { expect: Record<string, unknown> };
    raw.expect = { ...raw.expect, must_mentoin: ["memory"] };
    expect(() => parseScenario("demo.yaml", raw)).toThrow(/demo\.yaml: expect: .*must_mentoin/);
  });

  it("rejects a time after the end of the history", () => {
    const raw = parse(VALID) as { faults: { start: string }[] };
    raw.faults[0] = { ...raw.faults[0], start: "day9 14:00" } as { start: string };
    expect(() => parseScenario("demo.yaml", raw)).toThrow(/faults\.0\.start: .*day9 14:00/);
  });

  it("rejects a healthy scenario that names a culprit", () => {
    const raw = parse(VALID) as Record<string, unknown>;
    raw.faults = [];
    raw.expect = { healthy: true, culprit: ["Acme Chat"] };
    expect(() => parseScenario("demo.yaml", raw)).toThrow(/expect\.culprit/);
  });

  it("rejects a window that ends before it starts", () => {
    const raw = parse(VALID) as { expect: { window: { start: string; end: string } } };
    raw.expect.window = { start: "day3 17:00", end: "day3 14:00" };
    expect(() => parseScenario("demo.yaml", raw)).toThrow(/expect\.window\.end/);
  });
});
