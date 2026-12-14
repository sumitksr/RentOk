import type { ChatRequest, Pricing } from "./llm/types.ts";

// Money is stored as whole micro-rupees (1 INR = 1,000,000), because adding
// many tiny floating point amounts drifts.
const MICRO_INR = 1_000_000;

// Fixed, deliberately rounded-up rate, so budgets don't move with the market.
const INR_PER_USD = 100;

export const toMicroInr = (inr: number) => Math.round(inr * MICRO_INR);
export const toInr = (microInr: number) => microInr / MICRO_INR;

export function costMicroInr(
  pricing: Pricing,
  tokensIn: number,
  tokensOut: number,
): number {
  // USD per million tokens equals micro-USD per token.
  const microUsd =
    tokensIn * pricing.inputUsdPerMillion +
    tokensOut * pricing.outputUsdPerMillion;
  return Math.round(microUsd * INR_PER_USD);
}

// Worst-case cost, reserved before the call. A token covers at least one byte,
// so the byte count is a safe upper limit for input without a tokenizer.
export function maxCostMicroInr(request: ChatRequest, prices: Pricing[]): number {
  const overheadPerMessage = 16; // Role names and separators.
  const tokensIn = request.messages.reduce(
    (sum, m) => sum + Buffer.byteLength(m.content) + overheadPerMessage,
    0,
  );
  // The fallback may answer, so reserve for the most expensive candidate.
  return Math.max(
    ...prices.map((p) => costMicroInr(p, tokensIn, request.maxTokens)),
  );
}
