/**
 * USD per million tokens, [input, output], by model-name prefix. Used only to
 * estimate cost for the user; a model missing here has an unknown cost, which
 * is shown as such rather than as zero. Anthropic prices as of 2026-11.
 */
const PRICES: readonly (readonly [prefix: string, input: number, output: number])[] = [
  ["claude-haiku-5-5", 0.1, 0.5],
  ["claude-sonnet-5-5", 2, 10],
  ["claude-sonnet-5", 2, 10],
  ["claude-opus-5-5", 4, 20],
  ["claude-opus-5", 5, 25],
  ["claude-fable-5-2", 8, 40],
];

/** Estimated cost of one model call, or null when the model has no known price. */
export function estimateCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number | null {
  const price = PRICES.find(([prefix]) => model.startsWith(prefix));
  if (price === undefined) {
    return null;
  }
  return (inputTokens * price[1] + outputTokens * price[2]) / 1_000_000;
}
