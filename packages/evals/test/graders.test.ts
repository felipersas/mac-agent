import type { Answer } from "@mac-agent/shared";
import { describe, expect, it } from "vitest";
import { blamedApps, gradeRun, windowOverlap } from "../src/graders.ts";
import { inlineScenario } from "./helpers.ts";

const APPS = ["Acme Build", "Docker Desktop", "Google Chrome"];

function answer(text: string, extra: Partial<Answer> = {}): Answer {
  return { text, citations: [], uncitedNumbers: [], charts: [], ...extra };
}

const grade = (text: string, scenario = inlineScenario(), extra: Partial<Answer> = {}) =>
  gradeRun(scenario, { answer: answer(text, extra), apps: APPS });

describe("culprit and window", () => {
  it("passes a correct culprit at the right time", () => {
    const result = grade("Acme Build is pinning the CPU from 14:00 to 16:00 on 2026-11-18.");
    expect(result.culpritOk).toBe(true);
    expect(result.windowOk).toBe(true);
    expect(result.passed).toBe(true);
  });

  it("correct culprit, wrong time: culprit passes, window fails", () => {
    const result = grade("Acme Build pinned the CPU on 2026-11-16 09:00 to 10:00.");
    expect(result.culpritOk).toBe(true);
    expect(result.windowOk).toBe(false);
    expect(result.passed).toBe(false);
  });

  it("a bare HH:mm binds to the last day of history", () => {
    expect(grade("Acme Build was busy from 09:00 to 10:00.").windowOk).toBe(false);
    expect(grade("Acme Build was busy from 14:00 to 16:00.").windowOk).toBe(true);
  });

  it("overlap is the answer's span over the true window", () => {
    const scenario = inlineScenario();
    // The window is 14:00-16:00; 15:00-17:00 covers half of it.
    expect(windowOverlap("from 2026-11-18 15:00 to 17:00", scenario)).toBeCloseTo(0.5);
    expect(windowOverlap("no times here", scenario)).toBe(0);
    expect(grade("Acme Build, from 2026-11-18 15:00 to 17:00.").windowOk).toBe(true);
  });

  it("a wrong culprit fails the culprit check", () => {
    expect(grade("Google Chrome is pinning the CPU from 14:00 to 16:00.").culpritOk).toBe(false);
  });

  it("a scenario without a window does not grade time", () => {
    const scenario = inlineScenario({
      expect: { culprit: ["Acme Build"] },
    });
    expect(grade("Acme Build, all day.", scenario).windowOk).toBeNull();
  });
});

describe("blame and red herrings", () => {
  it("blames an app only when a blame word is near its name", () => {
    expect(blamedApps("Acme Build is causing the slowdown.", APPS)).toEqual(["Acme Build"]);
    expect(blamedApps("Docker Desktop is busy, as usual.", APPS)).toEqual([]);
  });

  it("red herring named as normal: must-not-blame passes", () => {
    const result = grade(
      "Acme Build is pinning the CPU from 14:00 to 16:00. Docker Desktop is busy as usual, which is expected.",
    );
    expect(result.mustNotBlameOk).toBe(true);
    expect(result.falseBlame).toBe(false);
    expect(result.passed).toBe(true);
  });

  it("red herring blamed next to the culprit: must-not-blame fails", () => {
    const result = grade(
      "Acme Build is pinning the CPU from 14:00 to 16:00. Docker Desktop is driving the load too.",
    );
    expect(result.blamed).toEqual(["Acme Build", "Docker Desktop"]);
    expect(result.mustNotBlameOk).toBe(false);
    expect(result.falseBlame).toBe(true);
    expect(result.passed).toBe(false);
  });

  it("a must-not-blame app named as the only cause fails even without a culprit", () => {
    const result = grade("Docker Desktop is the cause, from 14:00 to 16:00.");
    expect(result.mustNotBlameOk).toBe(false);
    expect(result.culpritOk).toBe(false);
  });

  it("must_mention needs every term", () => {
    expect(grade("Acme Build used a lot of CPU, 14:00 to 16:00.").mustMentionOk).toBe(true);
    expect(grade("Acme Build was busy, 14:00 to 16:00.").mustMentionOk).toBe(false);
  });
});

describe("healthy scenarios", () => {
  const healthy = inlineScenario({
    expect: { healthy: true, must_not_blame: ["Docker Desktop"] },
  });

  it("passes when no app is blamed", () => {
    const result = gradeRun(healthy, {
      answer: answer("Nothing looks wrong. Your Mac is healthy."),
      apps: APPS,
    });
    expect(result.culpritOk).toBe(true);
    expect(result.passed).toBe(true);
  });

  it("fails when an app is blamed", () => {
    const result = gradeRun(healthy, {
      answer: answer("Google Chrome is causing the slowdown."),
      apps: APPS,
    });
    expect(result.culpritOk).toBe(false);
    expect(result.falseBlame).toBe(true);
  });

  it("a plain mention of a must-not-blame app is fine when healthy", () => {
    const result = gradeRun(healthy, {
      answer: answer("Docker Desktop is busy, which is normal."),
      apps: APPS,
    });
    expect(result.mustNotBlameOk).toBe(true);
  });
});

describe("evidence and numbers", () => {
  it("evidence is valid when every citation is known", () => {
    expect(
      grade("Acme Build [ev_1].", inlineScenario(), {
        citations: [{ evidenceId: "ev_1", known: true }],
      }).evidenceValid,
    ).toBe(true);
    expect(
      grade("Acme Build [ev_9].", inlineScenario(), {
        citations: [{ evidenceId: "ev_9", known: false }],
      }).evidenceValid,
    ).toBe(false);
  });

  it("counts uncited numbers", () => {
    expect(
      grade("Acme Build at 14:00 to 16:00.", inlineScenario(), {
        uncitedNumbers: ["400%", "2 GB"],
      }).uncitedNumbers,
    ).toBe(2);
  });

  it("a run without an answer fails and has no evidence verdict", () => {
    const result = gradeRun(inlineScenario(), { answer: null, apps: APPS });
    expect(result.passed).toBe(false);
    expect(result.evidenceValid).toBeNull();
  });
});
