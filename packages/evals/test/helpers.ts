import { fileURLToPath } from "node:url";
import { parseScenario, type Scenario } from "../src/scenario.ts";

export const SUITE_DIR = fileURLToPath(new URL("../scenarios/chat", import.meta.url));

/** A scenario from the shipped suite, by file name without the extension. */
export function suiteScenario(name: string): Scenario {
  return parseScenario(`${name}.yaml`, {
    id: name,
    seed: 1,
    history: { days: 3, profile: "developer-laptop" },
    question: "q",
    expect: { culprit: ["x"] },
  });
}

/** A scenario built inline; `faults` and `distractors` take the YAML shape. */
export function inlineScenario(overrides: Record<string, unknown> = {}): Scenario {
  return parseScenario("inline.yaml", {
    id: "inline-scenario",
    seed: 7,
    history: { days: 3, profile: "developer-laptop" },
    question: "Why is my Mac slow?",
    expect: {
      culprit: ["Acme Build"],
      window: { start: "day3 14:00", end: "day3 16:00", min_overlap: 0.5 },
      must_mention: ["CPU"],
      must_not_blame: ["Docker Desktop"],
    },
    ...overrides,
  });
}
