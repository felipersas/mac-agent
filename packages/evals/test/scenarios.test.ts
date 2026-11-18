import { buildHistory } from "@mac-agent/agent/eval-kit";
import { describe, expect, it } from "vitest";
import { generateHistory } from "../src/generator.ts";
import { loadSuite } from "../src/scenario.ts";
import { SUITE_DIR } from "./helpers.ts";

describe("chat suite", () => {
  const scenarios = loadSuite(SUITE_DIR);

  it("has ten scenarios with unique ids", () => {
    expect(scenarios).toHaveLength(10);
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(10);
    expect(scenarios.filter((s) => s.healthy)).toHaveLength(2);
  });

  it.each(scenarios.map((s) => [s.id, s] as const))("%s generates a history", (_id, scenario) => {
    const history = buildHistory(generateHistory(scenario));
    expect(history.ticks.length).toBeGreaterThan(1000);
    expect(history.loginItems.length).toBeGreaterThan(0);
  });
});
