import { randomUUID } from "node:crypto";
import type { Db } from "mongodb";
import { parseChatRequest } from "@/lib/chat-request";
import { costMicroInr, maxCostMicroInr } from "@/lib/cost";
import { bearerToken, errorResponse } from "@/lib/http";
import {
  findKey,
  reserveBudget,
  settleBudget,
  type VirtualKey,
} from "@/lib/keys";
import { callLlm, configuredApis } from "@/lib/llm";
import { LlmError } from "@/lib/llm/types";
import { getDb } from "@/lib/mongodb";
import { logUsage, type UsageLog } from "@/lib/usage";

// Seconds. Must exceed the sum of the provider timeouts.
export const maxDuration = 60;

export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) return errorResponse(401, "Missing API key");

  // If the database is down we can't check budgets, so fail closed.
  let db: Db;
  let key: VirtualKey | null;
  try {
    db = await getDb();
    key = await findKey(db, token);
  } catch (error) {
    console.error("Key lookup failed:", error);
    return errorResponse(503, "Gateway database is unavailable");
  }
  if (!key) return errorResponse(401, "Invalid API key");

  const body = await request.json().catch(() => undefined);
  if (body === undefined) return errorResponse(400, "Body must be valid JSON");

  const chatRequest = parseChatRequest(body);
  if (typeof chatRequest === "string") return errorResponse(400, chatRequest);

  const apis = configuredApis();
  if (apis.length === 0) {
    console.error("No provider API keys are set");
    return errorResponse(503, "No LLM provider is configured");
  }

  let reservationId: string | null;
  try {
    const maxCost = maxCostMicroInr(
      chatRequest,
      apis.map((api) => api.pricing),
    );
    reservationId = await reserveBudget(db, key._id, maxCost);
  } catch (error) {
    console.error("Budget reservation failed:", error);
    return errorResponse(503, "Gateway database is unavailable");
  }
  if (!reservationId) {
    return errorResponse(
      402,
      "Budget exceeded: this request could cost more than the key has left. A lower max_tokens may fit.",
    );
  }

  const startedAt = new Date();
  try {
    const { api, result } = await callLlm(chatRequest, apis);
    const cost = costMicroInr(api.pricing, result.tokensIn, result.tokensOut);

    await record(db, reservationId, {
      keyId: key._id,
      status: "ok",
      provider: api.name,
      model: api.model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      cost,
      latencyMs: Date.now() - startedAt.getTime(),
      createdAt: startedAt,
    });

    return Response.json(
      {
        id: `chatcmpl-${randomUUID()}`,
        object: "chat.completion",
        created: Math.floor(startedAt.getTime() / 1000),
        model: api.model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: result.content },
            finish_reason: result.finishReason,
          },
        ],
        usage: {
          prompt_tokens: result.tokensIn,
          completion_tokens: result.tokensOut,
          total_tokens: result.tokensIn + result.tokensOut,
        },
      },
      { headers: { "x-gateway-provider": api.name } },
    );
  } catch (error) {
    await record(db, reservationId, {
      keyId: key._id,
      status: "error",
      provider: null,
      model: null,
      tokensIn: 0,
      tokensOut: 0,
      cost: 0,
      latencyMs: Date.now() - startedAt.getTime(),
      createdAt: startedAt,
    });

    // Provider details stay in the server logs.
    if (error instanceof LlmError && error.status === 400) {
      return errorResponse(400, "The LLM provider rejected this request");
    }
    return errorResponse(502, "All LLM providers failed, try again later");
  }
}

// Never throws: the answer is already paid for, so the caller should still get
// it if recording fails. The log line has what is needed to fix the spend.
async function record(db: Db, reservationId: string, log: UsageLog) {
  const results = await Promise.allSettled([
    settleBudget(db, log.keyId, reservationId, log.cost),
    logUsage(db, log),
  ]);
  for (const result of results) {
    if (result.status === "rejected") {
      console.error("Recording usage failed:", log, result.reason);
    }
  }
}
