# DECISIONS

> Working draft. **[TODO]** = still for me to decide or write. Remove every marker before submitting.

## What I built

A small HTTP gateway that sits between callers and LLM providers. Callers use a gateway-issued key with a rupee budget, and the gateway blocks any request that could exceed it before a provider is called. It tries Gemini first, falls back to OpenAI, and logs tokens and cost for every request in MongoDB. Real provider keys exist only in server environment variables.

Boilerplate used: `create-next-app` (TypeScript, App Router).

## Moving parts and request lifecycle

```
Client (Authorization: Bearer gw_...)
  |
  v
POST /v1/chat/completions
  1. Hash the key, find it in MongoDB ---- unknown -------> 401
  2. Validate the body ------------------- bad -----------> 400
  3. Reserve the worst-case cost --------- over budget ---> 402, no provider called
  4. callLlm(): Gemini, then OpenAI ------ both fail -----> 502, reservation released
  5. Replace reservation with actual cost, write usage log
  6. Return the answer

MongoDB unreachable at step 1 or 3 ----------------------> 503, no provider called
```

| Part | Job |
|---|---|
| `lib/keys.ts` | Keys, atomic reservations, settling |
| `lib/cost.ts` | Token prices to rupees, worst-case estimate |
| `lib/llm/index.ts` | `callLlm()`: the common function, provider order, fallback |
| `lib/llm/api/*.ts` | One file per model: name, URL, price, timeout |
| `lib/usage.ts` | Usage log, answers "how much has key X spent?" via `GET /usage` |

## Key decisions

### 1. Next.js on Vercel
- **Options:** FastAPI on Render; Next.js on Vercel.
- **Picked:** Next.js on Vercel, because free hosts that put idle services to sleep would make a reviewer's first request slow.
- **Tradeoff accepted:** functions are serverless. Cold starts still exist, requests have a maximum duration, and in-memory state is not shared between instances, so budgets must live in the database.

### 2. MongoDB
- **Options:** Postgres; MongoDB.
- **Picked:** MongoDB. [TODO: your own reason.]
- **Tradeoff accepted:** updates are atomic per document, but changing a key's spend and inserting its usage log touches two documents. That needs a transaction, or an accepted risk of small mismatches.

### 3. Budget unit
- **Options:** requests, tokens, rupees.
- **Picked:** rupees. A long prompt costs more than a short one, and the same tokens cost different amounts on different models.
- **How:** provider token counts x list price in USD x a fixed 100 INR per USD, stored as whole micro-rupees to avoid floating point drift. List prices apply even when a free tier is used.
- **Tradeoff accepted:** prices and the exchange rate are in code and can go stale. Cached-input discounts are ignored, so cost can be slightly overestimated.

### 4. Streaming or non-streaming
**Picked:** non-streaming, because the final token usage arrives with the response, which keeps cost accounting simple. Tradeoff: callers wait for the full answer.

### 5. API shape
- **Picked:** a small subset of OpenAI's chat completions format. Gemini offers a compatible endpoint, so both providers share one helper and no SDK is needed.
- **Tradeoff accepted:** only `messages`, `max_tokens` and `model: "auto"` are accepted. Anything else gets a clear 400 rather than being silently ignored, so some existing OpenAI clients will need changes.

### 6. Sync or async logging
- **Picked:** sync. The spend and the log are written before the answer is returned.
- **Why:** a serverless function can be paused once it has responded, which could lose background writes, and the next budget check needs the latest spend.
- **Tradeoff accepted:** one database round trip of extra latency, small next to an LLM call. If the write fails, the caller still gets the answer and the failure goes to the server log.

### 7. One file per model behind a common function
- **Picked:** each model has its own file in `lib/llm/api`, all implementing the same `LlmApi` interface. The route only knows `callLlm()`. Adding a model means one new file and one line in the registry.
- **Tradeoff accepted:** a little more structure than two providers strictly need.

## Why enforce budgets at the gateway instead of trusting callers?

[TODO: the brief asks for this in your own words.]

## Concurrency: two requests on a nearly exhausted key

Handled. "Read the spend, then call" would let both requests through, so the gateway reserves first:

1. Estimate the worst-case cost: input bytes (a token is at least one byte) plus `max_tokens` of output, at the dearest provider's price.
2. One conditional MongoDB update adds the reservation only if `spent + active reservations + estimate <= limit`. Updates to a single document are atomic, so if only one request fits, only one is accepted. The other gets 402.
3. After the call, the reservation is replaced by the actual cost.

If the function crashes in between, the reservation expires after 120 seconds, longer than the 60-second request limit, so it cannot lock the budget forever.

Tested with 50 simultaneous reservations against a real MongoDB: exactly the 3 that fit were accepted.

Tradeoff accepted: the estimate is deliberately high, so a key near its limit is refused slightly early. A lower `max_tokens` can still fit.

## Fallback policy

Gemini (`gemini-3.5-flash-lite`) is the primary and OpenAI (`gpt-4o`) is the fallback.

- **One attempt each, no retries.** If Gemini fails, a different provider is more likely to work than the same one again, and the caller waits less.
- **Any failure triggers the fallback:** timeout, network error, any HTTP error, or a response without token usage (it could not be charged to a key).
- **Why even a 400:** it can be specific to one provider. Gemini, for example, returns 400 for an invalid API key, which is our problem and not the caller's. If every provider returns 400, the caller gets 400, because the request itself is the likely problem. Otherwise the caller gets 502.
- **Timeouts:** 20s for Gemini, then 30s for OpenAI, which fits inside the route's 60s limit.

Tradeoffs accepted:
- A slow Gemini makes the caller wait 20s before the fallback starts. There is no circuit breaker, so this repeats on every request during an outage.
- A request that timed out may still be billed by the provider, and the gateway has no usage figures for it.
- GPT-4o costs about 8x more for input and 4x more for output than the primary. Budgets reserve at its price, so a key is refused earlier than Gemini alone would need.
- OpenAI shuts `gpt-4o` down on 14 January 2027. Replacing it means editing one file. [TODO: your reason for choosing it.]
- The two models can answer differently. The `x-gateway-provider` header shows which one was used.

## What I deliberately did not build

- Polished frontend: the brief says UI is not scored.
- Multi-tenant auth beyond simple keys: not required.
- LangSmith as the spend record: it gives visibility, but blocking needs a source of truth checked before the call. It may be added later for tracing only.
- Stretch goals (local model, router, semantic cache): the core comes first.
- Caching: identical prompts are not guaranteed to want identical answers, and it adds invalidation rules.
- Key revocation or editing endpoints: for now, delete the key's document in MongoDB.
- Monthly budget resets and rate limiting: a budget is a lifetime cap.
- [TODO: anything else you cut.]

## The decision I'm least confident about

[TODO: pick one and argue both sides. Candidates: worst-case reservations refusing requests early; falling back on every error; sync logging; no transaction between spend and log.]

## Where it breaks, and what I'd do with one more week

- **Crash after the provider answered but before recording:** that request's cost is lost.
- **Spend and log are two separate writes:** if one fails, they disagree. The key's `spent` decides the budget. A transaction would fix this.
- **Provider timeouts:** a timed-out call may still be billed, with no usage figures to charge.
- **The cap relies on providers respecting `max_completion_tokens`:** if one exceeds it, the last request can go slightly over budget.
- **Long Gemini outage:** every request waits for Gemini to fail first.
- **MongoDB down:** the gateway refuses all requests. Deliberate: without it, budgets cannot be enforced.

[TODO: what you would do with one more week, in order.]
