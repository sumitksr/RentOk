# LLM Gateway

A small HTTP service that sits between callers and LLM providers. Callers get a gateway-issued key with a rupee budget; the real provider keys never leave the server.

- **Virtual keys:** stored only as hashes, shown once when created
- **Budgets that block:** the worst-case cost is reserved before a provider is called, so simultaneous requests cannot overspend
- **Usage logging:** tokens, cost, model and time for every request sent to a provider
- **Fallback:** Gemini first, then OpenAI

**Live URL:** https://llm-gateway.sumitksr.xyz ([health check](https://llm-gateway.sumitksr.xyz/api/health))

Stack: Next.js route handlers (TypeScript), MongoDB, Vercel.

The home page explains the gateway and has a **Try it** form: paste a gateway key, send a message, and see the answer, provider, cost and remaining budget.

More reading: [DECISIONS.md](DECISIONS.md) for design and tradeoffs, [AI-LOG.md](AI-LOG.md) for how AI was used.

## How a request flows

```mermaid
flowchart TD
    A[Client with gw_ key] --> B{Key valid?}
    B -- no --> B1[401]
    B -- yes --> C{Body valid?}
    C -- no --> C1[400]
    C -- yes --> D{Worst-case cost fits the budget?}
    D -- no --> D1[402, no provider called]
    D -- yes, reserved --> E[Gemini]
    E -- fails --> F[OpenAI]
    F -- fails --> F1[502, reservation released]
    E -- ok --> G[Charge actual cost and log usage]
    F -- ok --> G
    G --> H[Answer]
```

## API

Every endpoint except the health check needs `Authorization: Bearer <token>`.

| Endpoint | Token | Purpose |
|---|---|---|
| `POST /v1/chat/completions` | Virtual key | Call an LLM |
| `GET /usage` | Virtual key | That key's own spend |
| `GET /usage?key=<key id>` | Admin | Any key's spend |
| `POST /admin/keys` | Admin | Create a key |
| `GET /api/health` | None | Check the database connection |

The examples use `BASE_URL`: `https://llm-gateway.sumitksr.xyz`, or `http://localhost:3000` when running locally.

### Create a key

```bash
curl -X POST "$BASE_URL/admin/keys" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "demo", "limitInr": 10}'
```

```json
{ "id": "key_...", "name": "demo", "limitInr": 10, "key": "gw_..." }
```

### Call an LLM

```bash
curl "$BASE_URL/v1/chat/completions" \
  -H "Authorization: Bearer $GATEWAY_KEY" -H "Content-Type: application/json" \
  -d '{"messages": [{"role": "user", "content": "Say hello"}], "max_tokens": 200}'
```

The response follows OpenAI's chat completion format, and the `x-gateway-provider` header shows who answered.

| Field | Notes |
|---|---|
| `messages` | Required. Text only, with role `system`, `user` or `assistant` |
| `max_tokens` | 1 to 4096, default 1024. A lower value reserves less budget |
| `model` | Omit, or `"auto"`: the gateway chooses |
| `stream` | Omit, or `false` |

Any other field returns a 400 instead of being silently ignored.

### See the spend

```bash
curl "$BASE_URL/usage" -H "Authorization: Bearer $GATEWAY_KEY"
```

Returns the limit, total spent, amount currently reserved and the last 20 requests.

### Errors

Errors look like `{"error": {"message": "..."}}`.

| Status | Meaning |
|---|---|
| 400 | Invalid request |
| 401 | Missing or unknown token |
| 402 | Over budget; no provider was called |
| 403 | A key asked for another key's usage |
| 404 | No key with that id |
| 502 | Every provider failed |
| 503 | Database unavailable, or no provider configured |

## Run it locally

Needs Node.js 22.18 or newer and a MongoDB database.

1. `npm install`
2. Copy `.env.example` to `.env` and fill it in.
3. `npm run dev`, then check that `http://localhost:3000/api/health` says `connected`.

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `MONGODB_DB` | Database name, default `llm_gateway` |
| `MONGODB_DNS_SERVER` | Local only, optional. Set to `8.8.8.8` if `mongodb+srv://` connections time out |
| `GEMINI_API_KEY` | Primary provider |
| `OPENAI_API_KEY` | Fallback provider |
| `ADMIN_TOKEN` | Protects key creation |

Generate an `ADMIN_TOKEN` with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Test

- `npm test`: fallback, cost and budget logic. The budget tests need a real MongoDB and are skipped unless `TEST_MONGODB_URI` is set.
- `npm run test:api`: builds the app and tests every endpoint over HTTP. Needs a MongoDB at `TEST_MONGODB_URI` (default `mongodb://127.0.0.1:27017`).

Both use fake providers and a throwaway database, so they cost nothing and never touch real data.

## Deploy to Vercel

1. Import this repo in Vercel.
2. Add the variables above under Environment Variables, except `MONGODB_DNS_SERVER`.
3. In MongoDB Atlas, allow `0.0.0.0/0` under Network Access, because Vercel's IP addresses change. Use a strong database password.
4. Deploy, then open `/api/health` on the new URL.

## Code layout

```
app/v1/chat/completions/   Chat endpoint: auth, budget, LLM call, logging
app/usage/, app/admin/     Spend lookup and key creation
lib/keys.ts                Virtual keys and atomic budget reservations
lib/cost.ts                Token prices to rupees
lib/usage.ts               Usage log
lib/llm/index.ts           callLlm(): the common function, with the fallback order
lib/llm/api/               One file per model
tests/                     Unit and endpoint tests
```

### Add a model

1. Create a file in `lib/llm/api/`. If the provider speaks OpenAI's format, copy `openai.ts` and change the values. Otherwise, export an object that implements `LlmApi` from `lib/llm/types.ts`.
2. Add it to the list in `lib/llm/index.ts`. The order is the fallback order.
3. Keep the total of all timeouts below `maxDuration` in the chat route.
