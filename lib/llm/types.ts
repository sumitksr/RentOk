export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type ChatRequest = { messages: ChatMessage[]; maxTokens: number };

// Every API file returns this shape, whatever its provider's own format is.
export type ChatResult = {
  content: string;
  finishReason: string;
  tokensIn: number;
  tokensOut: number; // Includes thinking tokens, which are billed as output.
};

export type Pricing = { inputUsdPerMillion: number; outputUsdPerMillion: number };

// The contract each file in lib/llm/api implements.
export type LlmApi = {
  name: string;
  model: string;
  pricing: Pricing;
  isConfigured(): boolean;
  complete(request: ChatRequest): Promise<ChatResult>;
};

export class LlmError extends Error {
  // HTTP status from the provider; undefined for timeouts and network errors.
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}
