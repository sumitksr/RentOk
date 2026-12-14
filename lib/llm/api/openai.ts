import { createOpenAiCompatibleApi } from "../openai-compatible.ts";

// Prices: https://developers.openai.com/api/docs/models/gpt-4o (checked 2026-12-14)
// OpenAI shuts gpt-4o down on 2027-01-14. Its suggested replacement is gpt-6-luna.
export const openai = createOpenAiCompatibleApi({
  name: "openai",
  model: "gpt-4o",
  baseUrl: "https://api.openai.com/v1",
  apiKeyEnv: "OPENAI_API_KEY",
  timeoutMs: 30_000,
  pricing: { inputUsdPerMillion: 2.5, outputUsdPerMillion: 10 },
});
