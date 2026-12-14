import { gemini } from "./api/gemini.ts";
import { openai } from "./api/openai.ts";
import {
  LlmError,
  type ChatRequest,
  type ChatResult,
  type LlmApi,
} from "./types.ts";

// The registry, in order of preference. To add a model: create a file in
// lib/llm/api and list it here. All timeouts together must stay below the chat
// route's maxDuration.
const APIS: LlmApi[] = [gemini, openai];

export function configuredApis(): LlmApi[] {
  return APIS.filter((api) => api.isConfigured());
}

// The common function every request goes through. It makes one attempt per API,
// and any failure moves on to the next one.
export async function callLlm(
  request: ChatRequest,
  apis: LlmApi[],
): Promise<{ api: LlmApi; result: ChatResult }> {
  const statuses: (number | undefined)[] = [];

  for (const api of apis) {
    try {
      return { api, result: await api.complete(request) };
    } catch (error) {
      console.error(`LLM API ${api.name} failed:`, error);
      statuses.push(error instanceof LlmError ? error.status : undefined);
    }
  }

  // If every provider said 400, the request itself is the likely problem.
  const allRejected = statuses.length > 0 && statuses.every((s) => s === 400);
  throw new LlmError("All LLM APIs failed", allRejected ? 400 : undefined);
}
