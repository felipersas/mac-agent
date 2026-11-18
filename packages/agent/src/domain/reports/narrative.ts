import type { Fact } from "@mac-agent/shared";

/**
 * Narrative handling. The model writes prose in which every figure is a
 * `{{fact:id}}` placeholder; code checks that no other number appears and
 * substitutes the real values. A wrong number cannot be written, only omitted.
 */

const PLACEHOLDER = /\{\{fact:([a-z0-9_]+)\}\}/g;
/** Digits that are not measurements: list markers, "top 3", ordinals. */
const HARMLESS = /^\s*\d+[.)](?:\s|$)|\btop \d+\b|\b\d+(?:st|nd|rd|th)\b/gim;

/** Whether a sentence states a figure directly instead of through a placeholder. */
function hasRawNumber(sentence: string): boolean {
  return /\d/.test(sentence.replace(PLACEHOLDER, "").replace(HARMLESS, ""));
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

function formatBytes(bytes: number): string {
  let value = Math.abs(bytes);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${bytes < 0 ? "-" : ""}${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${BYTE_UNITS[unit]}`;
}

function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min` : `${hours} h ${minutes % 60} min`;
}

/** A fact's value as it appears in a report. */
export function formatFact(fact: Pick<Fact, "value" | "unit">): string {
  const { value, unit } = fact;
  if (typeof value === "string") {
    return value;
  }
  switch (unit) {
    case "percent":
      return `${value.toFixed(Math.abs(value) < 10 ? 1 : 0)}%`;
    case "bytes":
      return formatBytes(value);
    case "duration":
      return formatDuration(value);
    case "score":
      return value.toFixed(1);
    default:
      return String(Math.round(value));
  }
}

export interface NarrativeProblems {
  /** Placeholders that name no fact. */
  readonly unknownFacts: string[];
  /** Sentences containing a figure written directly. */
  readonly rawNumbers: string[];
}

const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim() !== "");

/** What is wrong with a draft, if anything. */
export function checkNarrative(text: string, facts: readonly Fact[]): NarrativeProblems {
  const known = new Set(facts.map((fact) => fact.id));
  const unknownFacts = [...text.matchAll(PLACEHOLDER)]
    .map((match) => match[1] ?? "")
    .filter((id) => !known.has(id));
  return {
    unknownFacts: [...new Set(unknownFacts)],
    rawNumbers: sentences(text).filter(hasRawNumber),
  };
}

export const isClean = (problems: NarrativeProblems) =>
  problems.unknownFacts.length === 0 && problems.rawNumbers.length === 0;

/** Removes every sentence that still breaks the rules: the last resort. */
export function stripOffending(text: string, facts: readonly Fact[]): string {
  const known = new Set(facts.map((fact) => fact.id));
  return text
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => {
          const ids = [...sentence.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "");
          return !hasRawNumber(sentence) && ids.every((id) => known.has(id));
        })
        .join(" "),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Substitutes every placeholder with its fact's formatted value. */
export function renderNarrative(text: string, facts: readonly Fact[]): string {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  return text.replace(PLACEHOLDER, (match, id: string) => {
    const fact = byId.get(id);
    return fact === undefined ? match : formatFact(fact);
  });
}

/** The report text when no model is available: the headline facts, plainly. */
export function templateNarrative(facts: readonly Fact[]): string {
  const has = (id: string) => facts.some((fact) => fact.id === id);
  const lines = [
    "This report was produced without a language model, so it lists the figures without commentary.",
  ];
  if (has("cpu_avg") && has("cpu_peak")) {
    lines.push("The machine's CPU averaged {{fact:cpu_avg}} and peaked at {{fact:cpu_peak}}.");
  }
  if (has("mem_avg") && has("mem_peak")) {
    lines.push("Memory in use averaged {{fact:mem_avg}} and peaked at {{fact:mem_peak}}.");
  }
  if (has("top_cpu_1_name") && has("top_cpu_1")) {
    lines.push(
      "The busiest application was {{fact:top_cpu_1_name}}, averaging {{fact:top_cpu_1}} of a core.",
    );
  }
  if (has("anomalies")) {
    lines.push("Anomalies detected in the period: {{fact:anomalies}}.");
  }
  return lines.join("\n\n");
}
