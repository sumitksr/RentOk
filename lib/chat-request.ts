import type { ChatMessage, ChatRequest } from "./llm/types.ts";

const DEFAULT_MAX_TOKENS = 1024;
const MAX_TOKENS_LIMIT = 4096;
const ROLES = ["system", "user", "assistant"];
const FIELDS = ["model", "messages", "max_tokens", "stream"];

// Returns the parsed request, or a message explaining what is wrong with it.
// Unsupported fields are rejected rather than silently ignored.
export function parseChatRequest(body: unknown): ChatRequest | string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return "Body must be a JSON object";
  }
  const input = body as Record<string, unknown>;

  const unsupported = Object.keys(input).find((key) => !FIELDS.includes(key));
  if (unsupported) return `Unsupported field: ${unsupported}`;
  if (input.stream !== undefined && input.stream !== false) {
    return "Streaming is not supported";
  }
  if (input.model !== undefined && input.model !== "auto") {
    return 'The gateway chooses the model: omit "model" or set it to "auto"';
  }

  const { messages } = input;
  const validMessages =
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.every(
      (m) => ROLES.includes(m?.role) && typeof m?.content === "string",
    );
  if (!validMessages) {
    return "messages must be a non-empty array of {role, content}, with role system, user or assistant and text content";
  }

  const maxTokens = input.max_tokens ?? DEFAULT_MAX_TOKENS;
  if (
    !Number.isInteger(maxTokens) ||
    (maxTokens as number) < 1 ||
    (maxTokens as number) > MAX_TOKENS_LIMIT
  ) {
    return `max_tokens must be a whole number from 1 to ${MAX_TOKENS_LIMIT}`;
  }

  return {
    // Copy only known properties, so nothing extra reaches the provider.
    messages: messages.map(({ role, content }: ChatMessage) => ({ role, content })),
    maxTokens: maxTokens as number,
  };
}
