import { buildHistory, createFakeMetrics, detectAnomalies } from "@mac-agent/agent/eval-kit";
import { describe, expect, it } from "vitest";
import { generateHistory } from "../src/generator.ts";
import { DAY_MS, type Fault, loadSuite, MINUTE_MS, type Scenario } from "../src/scenario.ts";
import { SUITE_DIR } from "./helpers.ts";

/** The anomaly each injected fault should raise. */
const EXPECTED_KIND: Record<Fault["type"], string> = {
  runaway_cpu: "sustainedCpu",
  memory_leak: "memoryGrowth",
  memory_pressure: "memoryPressure",
  disk_growth: "diskDrop",
  energy_drain: "energyDrain",
  helper_swarm: "sustainedCpu",
  new_login_item: "newLoginItem",
};

/** Every `kind:subject` the detectors raise over the whole history, sampled every 5 minutes. */
function detectedOver(scenario: Scenario): Set<string> {
  const spec = generateHistory(scenario);
  const metrics = createFakeMetrics(buildHistory(spec));
  const found = new Set<string>();
  for (let now = spec.now - spec.durationMs + DAY_MS / 4; now <= spec.now; now += 5 * MINUTE_MS) {
    for (const candidate of detectAnomalies(metrics, now)) {
      found.add(`${candidate.kind}:${candidate.subject}`);
    }
  }
  return found;
}

describe("detectors over the eval suite", () => {
  const scenarios = loadSuite(SUITE_DIR);
  const results = scenarios.map((scenario) => {
    const detected = detectedOver(scenario);
    const expected = scenario.faults.map((fault) => EXPECTED_KIND[fault.type]);
    const hits = expected.filter((kind) =>
      [...detected].some((item) => item.startsWith(`${kind}:`)),
    );
    return { scenario, detected, expected, hits };
  });

  it.each(results.filter((r) => r.expected.length > 0).map((r) => [r.scenario.id, r] as const))(
    "%s: the injected fault is detected",
    (_id, result) => {
      expect(result.hits).toEqual(result.expected);
    },
  );

  it("raises nothing on a quiet healthy machine", () => {
    const quiet = results.find((result) => result.scenario.id === "healthy-quiet");
    expect([...(quiet?.detected ?? ["missing"])]).toEqual([]);
  });

  it("reports recall and precision", () => {
    const expected = results.reduce((sum, result) => sum + result.expected.length, 0);
    const hits = results.reduce((sum, result) => sum + result.hits.length, 0);
    const raised = results.reduce((sum, result) => sum + result.detected.size, 0);
    // An expected kind may be raised for more than one subject; count each scenario's
    // matching detections as true positives.
    const truePositives = results.reduce(
      (sum, result) =>
        sum +
        [...result.detected].filter((item) => result.expected.includes(item.split(":")[0] ?? ""))
          .length,
      0,
    );
    const extra = results
      .flatMap((result) =>
        [...result.detected]
          .filter((item) => !result.expected.includes(item.split(":")[0] ?? ""))
          .map((item) => `${result.scenario.id} -> ${item}`),
      )
      .sort();
    console.log(
      `detectors: recall ${hits}/${expected}, precision ${truePositives}/${raised}\nunexpected:\n  ${extra.join("\n  ")}`,
    );
    expect(hits).toBe(expected);
  });
});
