# AI LOG

## Tools I used

| Tool | What for |
|---|---|
| Claude Code (Claude Opus 5.5) | Understanding the brief, talking through the design, writing most of the code and tests, looking up current model prices in the provider docs, debugging, and first drafts of these docs |

Most of the code was generated, not typed by hand. My part was deciding what to build, pushing back when something didn't match what I knew, and testing it until I trusted it.

## Where the AI was wrong, and how I caught it

**The MongoDB connection.** My Atlas connection kept timing out locally. The AI's first conclusion was that I should replace my `mongodb+srv://` connection string with a different format. That didn't sound right to me, because the exact same URL works in my other projects. I told it so, and asked it to look again.

When it dug deeper, the URL turned out to be fine. Node on my machine was sending DNS lookups to a server at `127.0.0.1` that never replied, so the lookup for the Atlas address just hung. The real fix was an optional local setting (`MONGODB_DNS_SERVER`), with my URL unchanged. Vercel doesn't need it at all.

The first version of that fix was also only half right: it worked on the second request but not the first, because it set the DNS server through the wrong Node module. It only showed up because the check covered fresh starts, not just one warm server.

**A hidden hang in its own code.** The same problem exposed a real bug. The AI had assumed the MongoDB driver's 5-second timeout covered everything, but a stuck DNS lookup isn't covered by it, so a request could hang for over 45 seconds. It now gives up after 10 seconds and returns a 503.

**Smaller things:**
- Its first health endpoint used a Next.js setting (`dynamic = "force-dynamic"`) that this version of Next.js rejects. The build failed, and it switched to the supported way.
- Its first PowerShell curl example broke the JSON quoting on my Windows setup. It tested the command, saw it fail, and gave me a working version instead.

## Where I overrode the AI

- **Stack.** It suggested FastAPI and Postgres on Render. I went with Next.js and MongoDB on Vercel: Render's free servers sleep when idle, and I already use MongoDB in other projects.
- **Code structure.** It first put both providers in one file. I asked for one file per model behind a single common function, like a factory pattern, so adding or swapping a model means touching one file. That's how `lib/llm/api/` works now.
- **The OpenAI model.** It picked `gpt-6-luna`, the cheapest current model. I changed it to `gpt-4o` because I've used GPT-4o before and know how it behaves. It warned me that GPT-4o costs much more and that OpenAI shuts it down on 14 January 2027. I kept it anyway and noted the shutdown in `DECISIONS.md`.
- **LangSmith.** When I asked about LangSmith, it argued against using it as the cost store. I only meant it for tracing next to my own logging, so I corrected it. In the end I left it out to keep the scope small.

## How I stayed in control of code I didn't type

- **Secrets.** The real provider keys only ever lived in my local `.env` and in Vercel's settings. Before the first push, every file going into the repo was checked against the actual values in my `.env`. None of them appeared.
- **Budget logic.** This was the part I cared most about, so I wanted tests that prove it rather than trusting it: 50 simultaneous reservations against a real MongoDB, and 10 simultaneous requests through the API on a key with room for only two. Exactly the right number got through each time.
- **The provider call.** Besides tests with fake providers, we made real calls with my own keys: Gemini answered normally, and with the Gemini key deliberately broken, OpenAI answered instead. That's how we found out Gemini returns 400 for a bad key, which changed how I explain the fallback policy.
- **Endpoint tests.** I asked for tests that hit every endpoint the way a real client would. There are 35 of them, plus 15 unit tests, and they all run against a throwaway database with fake providers, so they cost nothing.
- **Reading the code.** I went through the chat route, `lib/keys.ts` and `lib/llm/index.ts` until I could explain every step without notes, because that's where the money logic lives.

## What I had to learn from scratch

Honestly, at the start I didn't fully understand what an LLM gateway was for. My first question was basically "so a person hits my backend and it calls an LLM, but for what?" What made it click was the AI's comparison to prepaid cards: each app gets its own card with a limit, every spend is recorded, and one card can be cancelled without touching the others.

The other new thing was the concurrency problem. I hadn't thought about two requests reading the same balance at the same moment and both getting through. I learned how a single conditional update in MongoDB can check and change a value in one atomic step. I got comfortable with it by reading the reservation code line by line and checking it against the concurrency tests.
