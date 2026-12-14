import { createOpenAiCompatibleApi } from "../openai-compatible.ts";

// Prices: https://ai.google.dev/gemini-api/docs/pricing (checked 2026-12-14)
export const gemini = createOpenAiCompatibleApi({
  name: "gemini",
  model: "gemini-3.5-flash-lite",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  apiKeyEnv: "GEMINI_API_KEY",
  timeoutMs: 20_000,
  pricing: { inputUsdPerMillion: 0.3, outputUsdPerMillion: 2.5 },
  // Thinking tokens are billed as output, so keep them low.
  reasoningEffort: "low",
});
