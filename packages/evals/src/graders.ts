import type { Answer } from "@mac-agent/shared";
import { DAY_MS, HISTORY_START_MS, MINUTE_MS, type Scenario } from "./scenario.ts";

/**
 * Deterministic graders. No model judges anything here: every check is a
 * rule that can be read and re-run. The rules are heuristics over text, so
 * each one states what it does and does not catch.
 */

export interface Grade {
  /** Every check that applies to the scenario passed. */
  readonly passed: boolean;
  /**
   * Faulty scenario: an expected culprit is named. Healthy scenario: no app is
   * blamed (specificity).
   */
  readonly culpritOk: boolean;
  /** Null when the scenario does not grade time. */
  readonly windowOk: boolean | null;
  readonly mustMentionOk: boolean;
  readonly mustNotBlameOk: boolean;
  /** Apps the answer blames, found by a blame phrase near the app name. */
  readonly blamed: readonly string[];
  /** The answer blames an app that is not an expected culprit (any app, when healthy). */
  readonly falseBlame: boolean;
  /** Every citation names evidence the run produced; null when there is no answer. */
  readonly evidenceValid: boolean | null;
  readonly uncitedNumbers: number;
}

/**
 * Words that make an app name a claim of cause. Matched within CONTEXT_CHARS of
 * the name. Negations are not detected: "X is not the cause" counts as blame.
 */
const BLAME = /\b(caus(?:e|es|ed|ing)|culprit|responsible|to blame|hogging|driving|the problem)\b/i;
const CONTEXT_CHARS = 80;

/** Local time mentions: `2026-11-18 14:00` (full) or `14:00` (bare). */
const TIME_MENTION = /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})|\b(\d{1,2}):([0-5]\d)\b/g;

export function mentions(text: string, name: string): boolean {
  return text.toLowerCase().includes(name.toLowerCase());
}

/** Apps blamed in the text: named within CONTEXT_CHARS of a blame word. */
export function blamedApps(text: string, apps: readonly string[]): string[] {
  return apps.filter((app) => {
    const lower = text.toLowerCase();
    const needle = app.toLowerCase();
    let at = lower.indexOf(needle);
    while (at !== -1) {
      const context = text.slice(
        Math.max(0, at - CONTEXT_CHARS),
        at + needle.length + CONTEXT_CHARS,
      );
      if (BLAME.test(context)) {
        return true;
      }
      at = lower.indexOf(needle, at + needle.length);
    }
    return false;
  });
}

/**
 * Times mentioned in the answer, in epoch ms. A bare `HH:mm` takes the date of
 * the last full date mentioned before it, or the last day of the history when
 * no date is given (the user asks about "now").
 */
export function mentionedTimes(text: string, scenario: Scenario): number[] {
  const lastDay = HISTORY_START_MS + (scenario.days - 1) * DAY_MS;
  let day = lastDay;
  const times: number[] = [];
  for (const match of text.matchAll(TIME_MENTION)) {
    if (match[1] !== undefined) {
      day = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      times.push(day + Number(match[4]) * 60 * MINUTE_MS + Number(match[5]) * MINUTE_MS);
    } else {
      times.push(day + Number(match[6]) * 60 * MINUTE_MS + Number(match[7]) * MINUTE_MS);
    }
  }
  return times;
}

/**
 * Overlap of the answer's time span with the true window, over the window's
 * length. The span runs from the earliest to the latest mentioned time; a
 * single time counts as one minute.
 */
export function windowOverlap(text: string, scenario: Scenario): number | null {
  if (scenario.window === null) {
    return null;
  }
  const times = mentionedTimes(text, scenario);
  if (times.length === 0) {
    return 0;
  }
  const start = Math.min(...times);
  const end = Math.max(...times, start + MINUTE_MS);
  const { fromMs, toMs } = scenario.window;
  const overlap = Math.max(0, Math.min(end, toMs) - Math.max(start, fromMs));
  return overlap / (toMs - fromMs);
}

export function gradeRun(
  scenario: Scenario,
  output: { readonly answer: Answer | null; readonly apps: readonly string[] },
): Grade {
  const { answer } = output;
  if (answer === null) {
    return {
      passed: false,
      culpritOk: false,
      windowOk: scenario.window === null ? null : false,
      mustMentionOk: false,
      mustNotBlameOk: false,
      blamed: [],
      falseBlame: false,
      evidenceValid: null,
      uncitedNumbers: 0,
    };
  }
  const text = answer.text;
  const blamed = blamedApps(text, output.apps);
  const culpritNamed = scenario.culprit.some((name) => mentions(text, name));

  const culpritOk = scenario.healthy ? blamed.length === 0 : culpritNamed;
  const overlap = windowOverlap(text, scenario);
  const windowOk =
    scenario.window === null || overlap === null ? null : overlap >= scenario.window.minOverlap;
  const mustMentionOk = scenario.mustMention.every((term) => mentions(text, term));
  // Naming a must-not-blame app is fine when a culprit is named too, unless it
  // is the one blamed. In a healthy scenario there is no culprit to name, so a
  // plain mention is fine there.
  const mustNotBlameOk = !scenario.mustNotBlame.some(
    (app) => mentions(text, app) && (blamed.includes(app) || (!scenario.healthy && !culpritNamed)),
  );
  const falseBlame = blamed.some((app) => scenario.healthy || !scenario.culprit.includes(app));

  return {
    passed: culpritOk && (windowOk ?? true) && mustMentionOk && mustNotBlameOk,
    culpritOk,
    windowOk,
    mustMentionOk,
    mustNotBlameOk,
    blamed,
    falseBlame,
    evidenceValid: answer.citations.every((citation) => citation.known),
    uncitedNumbers: answer.uncitedNumbers.length,
  };
}
