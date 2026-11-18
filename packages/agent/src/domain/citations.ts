import type { Answer } from "@mac-agent/shared";

const CITATION = /\[((?:ev_\d+)(?:\s*,\s*ev_\d+)*)\]/g;

/** A number with a unit: the kind of claim that must come from a tool result. */
const MEASUREMENT =
  /\b\d+(?:[.,]\d+)?\s?(?:%|percent\b|[KMGT]B\b|ms\b|seconds?\b|minutes?\b|hours?\b|cores?\b)/gi;

/** Evidence ids cited in the text, in order of first appearance. */
export function citedEvidence(text: string): string[] {
  const ids = new Set<string>();
  for (const match of text.matchAll(CITATION)) {
    for (const id of (match[1] ?? "").split(",")) {
      ids.add(id.trim());
    }
  }
  return [...ids];
}

/**
 * Measurements stated in a sentence or list item that cites no evidence. A
 * heuristic, used to warn in the trace and as an eval metric, never to block.
 */
export function uncitedMeasurements(text: string): string[] {
  const found: string[] = [];
  for (const unit of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (!unit.includes("[ev_")) {
      found.push(...(unit.match(MEASUREMENT) ?? []));
    }
  }
  return [...new Set(found.map((item) => item.trim()))];
}

/** Links an answer's citations to the evidence that exists in the thread. */
export function buildAnswer(text: string, evidenceCount: number, charts: Answer["charts"]): Answer {
  return {
    text,
    citations: citedEvidence(text).map((evidenceId) => ({
      evidenceId,
      known: Number(evidenceId.slice(3)) >= 1 && Number(evidenceId.slice(3)) <= evidenceCount,
    })),
    uncitedNumbers: uncitedMeasurements(text),
    charts,
  };
}
