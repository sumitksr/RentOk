import assert from "node:assert/strict";
import { test } from "node:test";
import { costMicroInr, maxCostMicroInr, toInr } from "../lib/cost.ts";

const cheap = { inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.5 };
const dear = { inputUsdPerMillion: 0.3, outputUsdPerMillion: 2.5 };

test("a million tokens costs the listed price at 100 INR per USD", () => {
  assert.equal(toInr(costMicroInr(dear, 1_000_000, 0)), 30);
  assert.equal(toInr(costMicroInr(dear, 0, 1_000_000)), 250);
});

test("the reservation uses the dearest price and counts bytes, not characters", () => {
  const request = { messages: [{ role: "user", content: "नमस्ते" }], maxTokens: 100 };
  // 6 characters, 18 bytes, plus 16 tokens of message overhead.
  assert.equal(
    maxCostMicroInr(request, [cheap, dear]),
    costMicroInr(dear, 18 + 16, 100),
  );
});
