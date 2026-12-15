# DECISIONS

## What I built

A small LLM gateway that sits between apps and the model providers. Apps never see the real Gemini or OpenAI keys. They get a gateway key with a rupee budget, and the gateway refuses any request that could go over that budget before it calls a provider. Every request goes to Gemini first and falls back to OpenAI if Gemini fails, and the tokens and cost of each one are logged in MongoDB.

It's live at https://llm-gateway.sumitksr.xyz. I started from `create-next-app` and wrote the rest on top of it.

## Moving parts and the life of one request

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

| Part | What it does |
|---|---|
| `app/v1/chat/completions/route.ts` | Runs the six steps above |
| `lib/keys.ts` | Creates keys, reserves budget atomically, settles the real cost |
| `lib/cost.ts` | Turns token counts into rupees, and works out the worst case |
| `lib/llm/index.ts` | `callLlm()`, the one function every request goes through, with the fallback order |
| `lib/llm/api/*.ts` | One file per model: its URL, price and timeout. Adding a model is a new file plus one line |
| `lib/usage.ts` | The usage log, which `GET /usage` reads to answer "how much has key X spent?" |

## My five main decisions

### 1. Next.js on Vercel, not a separate Python server

- **Options:** FastAPI on Render, or Next.js on Vercel.
- **Picked:** Next.js on Vercel. Free servers on Render go to sleep when nobody uses them, so the first request after a quiet period can take a long time. I didn't want a reviewer's first try to look broken.
- **What I gave up:** every request runs as a serverless function. Nothing stays in memory between requests and there is a time limit per request, so anything that matters, like how much a key has spent, has to live in the database.

### 2. MongoDB

- **Options:** Postgres or MongoDB.
- **Picked:** MongoDB, because I already use it in my other projects and could move faster with it. It also fit the problem better than I expected: a key, its limit, what it has spent and its open reservations all sit in one document, so a single update can check and change the budget in one go.
- **What I gave up:** recording a request touches two documents, the key and the log entry, and I didn't use a transaction for that. If one write fails, the two can disagree. The key's `spent` is the one the budget trusts.

### 3. Budgets in rupees, reserved before the call

- **Options:** limit by number of requests, by tokens, or by rupees.
- **Picked:** rupees. A request count treats a one-line prompt the same as a huge one, and the same tokens cost different amounts on Gemini and GPT-4o. Rupees are what the company actually cares about.
- **How:** tokens multiplied by the provider's list price in USD, at a fixed ₹100 per USD, stored as whole micro-rupees so tiny amounts don't drift. Before calling, the gateway reserves the worst case. The real cost replaces it afterwards.
- **What I gave up:** prices and the exchange rate are written in the code, so they can go out of date. Cached-input discounts are ignored, so the cost can come out slightly high.

### 4. Non-streaming, in OpenAI's format

- **Picked:** callers get the whole answer at once. The provider only reports the final token count at the end, and I need that number to charge the key correctly. Streaming would mean charging for an answer that's still in progress, or that gets cut off halfway.
- The request and response follow a small part of OpenAI's chat format. Gemini offers an OpenAI-compatible endpoint, so both providers share one helper and I didn't need either SDK.
- **What I gave up:** callers wait for the full answer, and only `messages`, `max_tokens` and `model: "auto"` are accepted. Anything else gets a clear 400 rather than being quietly ignored.

### 5. Logging before replying, not in the background

- **Picked:** the spend and the log entry are written before the answer goes back.
- **Why:** on Vercel, a function can be frozen as soon as it has replied, so background writes could be lost. The next budget check also needs the latest spend straight away.
- **What I gave up:** one extra database round trip per request, which is small next to the LLM call. If the write fails, the caller still gets the answer (it's already paid for) and the error goes to the server log.

## Why enforce budgets at the gateway instead of trusting callers?

Because the callers are exactly the thing the budget protects against. If every app had to count its own spend, one app with a bug, an infinite loop or a leaked key would just keep going, and nobody would find out until the bill came. The gateway is the only place every request has to pass through, so it's the only place a limit can actually be enforced. It also means the real provider keys stay with me. An app only holds a gateway key, and if that leaks, the damage stops at that key's budget.

## Concurrency: two requests on a nearly empty key

I handled this, and it was the part I thought about most. The obvious approach, "read how much is left, then call", fails: two requests read the same balance at the same moment, both see enough money, and both go through.

So the gateway reserves first:

1. It works out the worst case for the request: the size of the input (a token is never smaller than a byte) plus `max_tokens` of output, at the most expensive provider's price.
2. One conditional MongoDB update adds a reservation only if `spent + open reservations + this request <= limit`. MongoDB applies a single-document update atomically, so if there is room for one request, only one gets in. The other gets a 402.
3. After the call, the reservation is swapped for the real cost.

If the function crashes in the middle, the reservation expires after 120 seconds, longer than the 60-second request limit, so it can't block the key forever.

I tested this with 50 reservations at once against a real MongoDB, and through the API with 10 simultaneous requests on a key with room for two. Exactly the ones that fit got through.

## Fallback policy

Gemini (`gemini-3.5-flash-lite`) goes first and OpenAI (`gpt-4o`) is the fallback.

- **One try each, no retries.** If Gemini just failed, trying a different provider has a better chance than asking Gemini again, and the caller waits less.
- **Any failure moves on:** a timeout, a network error, any HTTP error, or an answer with no token count (which I couldn't charge for).
- **Even a 400.** A 400 sounds like the caller's fault, but testing showed why it isn't always: Gemini returns 400 for an invalid API key, which is my problem, not the caller's. If both providers return 400, the caller gets 400, because then the request itself is probably bad. Anything else is a 502.
- **Timeouts:** 20 seconds for Gemini, then 30 for OpenAI, which fits inside the 60-second limit.

What this costs:
- While Gemini is down, every request waits up to 20 seconds before trying OpenAI.
- A call that timed out may still be billed by the provider, and I have no token count to charge for it.
- GPT-4o is much more expensive than Gemini Flash-Lite, and budgets reserve at the higher price. A default request (1024 `max_tokens`) holds about ₹1 for a moment, even though Gemini usually charges a fraction of a paisa.
- OpenAI is shutting `gpt-4o` down on 14 January 2027. Switching to another model is a one-file change.

## What I deliberately did not build

- **A real frontend.** The brief says UI isn't scored. The home page is a single page that explains the gateway and has a small form to try a key.
- **An admin dashboard.** Keys are created with one API call. Putting an admin token into a web page would be a security risk for no real gain.
- **Streaming,** for the cost reasons above.
- **Caching.** The same prompt doesn't always want the same answer, and getting cache invalidation right would have taken time away from the core.
- **Revoking or editing keys, monthly resets and rate limiting.** Useful, but not part of the core. A budget is a lifetime cap for now, and a key can be removed by deleting its document.
- **LangSmith.** I thought about adding it for tracing. It shows what was spent after the fact, but blocking has to happen before the call, so MongoDB stays the source of truth. Tracing could be added later.
- **The stretch goals.** The brief says a solid core beats a broken extra.

## The decision I'm least confident about

Reserving the worst-case cost before every call.

**For it:** it is the only way I found to make the budget a hard limit. If I reserved only an average cost, a long answer could push a key over its limit, and with several requests running at once, small overshoots add up.

**Against it:** it is pessimistic, especially with GPT-4o as the fallback. A default request reserves around ₹1 even though it will almost always be answered by Gemini for less than a paisa. A key with ₹1.50 left can only run one request at a time, and a key with less than ₹1 left gets refused even though it could afford a normal answer. Callers can work around this by sending a smaller `max_tokens`, but they have to know to do that.

If I were sure Gemini rarely fails, I'd reserve at Gemini's price and charge the difference only when the fallback is actually used, accepting a small, bounded overshoot. I kept the strict version because the brief says the budget must actually block.

## Where it breaks

- **A crash after the provider answered but before recording:** that request's cost is never charged.
- **Spend and log are separate writes:** if one fails, they disagree.
- **Timeouts:** a timed-out call may still be billed by the provider.
- **The limit trusts the providers to respect `max_completion_tokens`:** if one doesn't, the last request can go slightly over budget.
- **A long Gemini outage:** every request waits 20 seconds first.
- **MongoDB down:** the gateway refuses everything. That's deliberate: without the database, no budget can be checked.

## With one more week

1. Write the spend and the log entry in one transaction, so they can never disagree.
2. Add a simple circuit breaker: after a few Gemini failures in a row, go straight to OpenAI for a minute.
3. Replace GPT-4o before its shutdown, and move the price table into the database so prices can change without a deploy.
4. Add key revocation, monthly budget resets and a per-key rate limit.
5. Support streaming, charging from the final usage chunk the providers send.
