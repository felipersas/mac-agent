import { AGENT_VERSION } from "@mac-agent/agent";
import { expect, it } from "vitest";
import { EVALS_PACKAGE } from "../src/index.ts";

it("resolves workspace packages", () => {
  expect(EVALS_PACKAGE).toBe("@mac-agent/evals");
  expect(typeof AGENT_VERSION).toBe("string");
});
