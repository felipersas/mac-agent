import type { MetricsPort } from "../ports/index.ts";

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function bigrams(text: string): Set<string> {
  const padded = ` ${text} `;
  const grams = new Set<string>();
  for (let index = 0; index < padded.length - 1; index += 1) {
    grams.add(padded.slice(index, index + 2));
  }
  return grams;
}

/** Dice coefficient over character bigrams, 0..1. */
function similarity(a: string, b: string): number {
  const [left, right] = [bigrams(a), bigrams(b)];
  let shared = 0;
  for (const gram of left) {
    if (right.has(gram)) {
      shared += 1;
    }
  }
  return (2 * shared) / (left.size + right.size);
}

export interface ApplicationMatch {
  /** The recorded name, when the query identifies exactly one application. */
  readonly exact: string | null;
  /** Other recorded names close to the query, best first. */
  readonly close: string[];
}

/** Finds a recorded application by name, tolerating case, punctuation and typos. */
export function matchApplication(metrics: MetricsPort, query: string): ApplicationMatch {
  const wanted = normalize(query);
  const names = metrics.applications();
  const exact = names.find((name) => normalize(name) === wanted) ?? null;
  const containing = names.filter((name) => name !== exact && normalize(name).includes(wanted));
  const similar = names
    .filter((name) => name !== exact && !containing.includes(name))
    .map((name) => ({ name, score: similarity(wanted, normalize(name)) }))
    .filter((candidate) => candidate.score >= 0.35)
    .sort((a, b) => b.score - a.score)
    .map((candidate) => candidate.name);
  const close = [...containing, ...similar].slice(0, 5);
  // A single partial match ("chrome" for "Google Chrome") is unambiguous.
  return exact === null && containing.length === 1 && containing[0] !== undefined
    ? { exact: containing[0], close: similar.slice(0, 4) }
    : { exact, close };
}
