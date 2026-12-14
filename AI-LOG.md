# AI LOG

> Working draft. Only record things that really happened. Remove every **[TODO]** before submitting.

## Tools and models used

| Tool | Used for |
|---|---|
| Claude Code (Claude Opus 5.5) | Breaking down the brief, discussing architecture, project setup, MongoDB connection helper, health endpoint, chat endpoint, provider fallback, virtual keys, budgets, usage logging, tests, first drafts of this file and `DECISIONS.md` |

## Where the AI was wrong or misleading, and how I caught it

[TODO: add a real technical example when one comes up: what it said, how you noticed, what you changed.]

Minor so far: I asked about using LangSmith, and the AI argued against replacing my database with it. I had meant tracing alongside my own service, and corrected it.

## Where I overrode the AI

The AI suggested FastAPI and Postgres on Render. I chose Next.js and MongoDB on Vercel, because I did not want the service going to sleep when idle. [TODO: add why MongoDB over Postgres.]

The AI first put both providers in one file. I asked for one file per model behind a common function, similar to a factory pattern, so adding or changing a model stays in one place.

The AI picked `gpt-6-luna` as the OpenAI model. I changed it to `gpt-4o`. [TODO: why.]

## How I stayed in control of code I didn't type

[TODO: what you reviewed and tested yourself, covering secrets, budget logic and the provider call.]

## What I had to learn from scratch

[TODO: the topic, and how you got up to speed.]

## Running notes

- Started from the brief; established what a gateway is for: one place for keys, budgets, logging and fallback.
- Scaffolded Next.js and added the MongoDB driver.
- The AI's first health endpoint used `dynamic = "force-dynamic"`, which this Next.js version rejects when Cache Components is on. The build caught it, and the AI replaced it with `connection()`.
- I chose Gemini and OpenAI as providers. The AI looked up current model names and prices in the official docs, then wrote the endpoint and fallback. Tested against fake providers only so far.
- The AI built keys, budgets, usage logging and the admin endpoints. It tested them end to end on a temporary local MongoDB with fake providers, including 10 simultaneous requests on a nearly exhausted key. [TODO: add what you saw when testing with real providers.]
- I asked for tests of the API endpoints. The AI wrote 35 that run against the built app, then made one real call to each provider: Gemini answered normally, and OpenAI answered when the Gemini key was deliberately wrong.
- Testing exposed a flaw in the AI's MongoDB helper: it assumed the driver's 5-second timeout covered everything, but a stuck DNS lookup for a `mongodb+srv://` address hung for over 45 seconds. The AI added an overall 10-second limit.
- The AI told me to switch to a different MongoDB connection string. I pushed back because the same URL works in my other projects. The URL was fine: Node on my PC was using a DNS server that did not reply. The fix was a local DNS setting, with the URL unchanged.
