import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { callLlm } from "../lib/llm/index.ts";
import { createOpenAiCompatibleApi } from "../lib/llm/openai-compatible.ts";

// A local fake provider: the first path segment picks its behaviour.
const good = {
  choices: [{ message: { content: "hi" }, finish_reason: "stop" }],
  // 5 thinking tokens appear only in the total.
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 9 },
};
let server, origin, hits;

before(async () => {
  process.env.FAKE_LLM_KEY = "test";
  server = createServer((req, res) => {
    const mode = req.url.split("/")[1];
    hits.push(mode);
    if (mode === "hang") return;
    const status = /^\d+$/.test(mode) ? Number(mode) : 200;
    res.writeHead(status, { "Content-Type": "application/json" });
    const { usage, ...withoutUsage } = good;
    res.end(JSON.stringify(mode === "nousage" ? withoutUsage : { ...withoutUsage, usage }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  hits = [];
});

const run = (...modes) =>
  callLlm(
    { messages: [{ role: "user", content: "hello" }], maxTokens: 10 },
    modes.map((name) =>
      createOpenAiCompatibleApi({
        name,
        model: "fake",
        baseUrl: `${origin}/${name}`,
        apiKeyEnv: "FAKE_LLM_KEY",
        timeoutMs: 200,
        pricing: { inputUsdPerMillion: 1, outputUsdPerMillion: 1 },
      }),
    ),
  );

test("a healthy primary means the fallback is never called", async () => {
  const { api } = await run("ok", "backup");
  assert.equal(api.name, "ok");
  assert.deepEqual(hits, ["ok"]);
});

test("thinking tokens count as output", async () => {
  const { result } = await run("ok");
  assert.deepEqual([result.tokensIn, result.tokensOut], [3, 6]);
});

for (const failure of ["500", "429", "401", "400", "hang", "nousage"]) {
  test(`falls back when the primary fails: ${failure}`, async () => {
    const { api } = await run(failure, "backup");
    assert.equal(api.name, "backup");
    assert.deepEqual(hits, [failure, "backup"]);
  });
}

test("reports 400 only when every provider rejects the request", async () => {
  await assert.rejects(run("400", "400"), { status: 400 });
  await assert.rejects(run("400", "500"), { status: undefined });
});
