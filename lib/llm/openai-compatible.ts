import { LlmError, type LlmApi, type Pricing } from "./types.ts";

type Config = {
  name: string;
  model: string;
  baseUrl: string;
  apiKeyEnv: string;
  timeoutMs: number;
  pricing: Pricing;
  // Only for models that think before answering; others reject the field.
  reasoningEffort?: "low";
};

// Factory for providers that speak OpenAI's chat completions format.
// A provider with a different format implements LlmApi in its own file instead.
export function createOpenAiCompatibleApi(config: Config): LlmApi {
  return {
    name: config.name,
    model: config.model,
    pricing: config.pricing,

    isConfigured: () => Boolean(process.env[config.apiKeyEnv]),

    async complete(request) {
      const response = await fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env[config.apiKeyEnv]}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages: request.messages,
          max_completion_tokens: request.maxTokens,
          // Left out of the JSON when undefined.
          reasoning_effort: config.reasoningEffort,
        }),
        // Covers reading the body too, not just waiting for headers.
        signal: AbortSignal.timeout(config.timeoutMs),
      });

      if (!response.ok) {
        const detail = (await response.text()).slice(0, 300);
        throw new LlmError(`HTTP ${response.status}: ${detail}`, response.status);
      }

      const data = await response.json();
      const choice = data.choices?.[0];
      const usage = data.usage;
      // Without usage we could not charge the caller, so treat it as a failure.
      if (
        !choice?.message ||
        !Number.isFinite(usage?.prompt_tokens) ||
        !Number.isFinite(usage?.total_tokens)
      ) {
        throw new LlmError("Response is missing choices or usage");
      }

      return {
        content: choice.message.content ?? "",
        finishReason: choice.finish_reason ?? "stop",
        tokensIn: usage.prompt_tokens,
        // total - prompt also counts thinking tokens if the provider leaves
        // them out of completion_tokens.
        tokensOut: usage.total_tokens - usage.prompt_tokens,
      };
    },
  };
}
