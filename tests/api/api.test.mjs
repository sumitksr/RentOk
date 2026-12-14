// Tests the built app over HTTP with a real MongoDB and fake providers.
// Run with: npm run test:api
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import { MongoClient } from "mongodb";

const MONGO = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const DB_NAME = `gateway_api_test_${Date.now()}`;
const ADMIN = "test-admin-token";

async function freePort() {
  const server = createServer().listen(0);
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

// These variables take priority over .env, so real credentials are never used.
async function startGateway(mongoUri) {
  const port = await freePort();
  const gateway = { url: `http://localhost:${port}`, output: "" };
  const child = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-p", String(port)],
    {
      env: {
        ...process.env,
        MONGODB_URI: mongoUri,
        MONGODB_DB: DB_NAME,
        ADMIN_TOKEN: ADMIN,
        GEMINI_API_KEY: "fake",
        OPENAI_API_KEY: "fake",
        NODE_OPTIONS: `--import=${new URL("./fake-providers.mjs", import.meta.url).href}`,
      },
    },
  );
  child.stdout.on("data", (data) => (gateway.output += data));
  child.stderr.on("data", (data) => (gateway.output += data));
  gateway.stop = async () => {
    if (child.exitCode !== null) return;
    child.kill();
    await once(child, "exit");
  };

  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    if (await fetch(gateway.url).then((r) => r.ok, () => false)) return gateway;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await gateway.stop();
  throw new Error(`Gateway did not start:\n${gateway.output}`);
}

let gateway, mongo;

before(async () => {
  mongo = await new MongoClient(MONGO, { serverSelectionTimeoutMS: 3000 }).connect();
  gateway = await startGateway(MONGO);
});
after(async () => {
  await gateway?.stop();
  await mongo?.db(DB_NAME).dropDatabase();
  await mongo?.close();
});
beforeEach(() => {
  gateway.output = "";
});

const providersCalled = () =>
  [...gateway.output.matchAll(/FAKE_PROVIDER (\w+)/g)].map((match) => match[1]);

async function api(method, path, { token, body, raw, url = gateway.url } = {}) {
  const response = await fetch(url + path, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await response.text();
  return {
    status: response.status,
    provider: response.headers.get("x-gateway-provider"),
    text,
    json: text ? JSON.parse(text) : null,
  };
}

const chat = (token, text = "hello", extra = {}) =>
  api("POST", "/v1/chat/completions", {
    token,
    body: { messages: [{ role: "user", content: text }], max_tokens: 100, ...extra },
  });

async function newKey(limitInr = 10) {
  const { status, json } = await api("POST", "/admin/keys", {
    token: ADMIN,
    body: { name: "test", limitInr },
  });
  assert.equal(status, 201);
  return json;
}

const usage = async (key) => (await api("GET", "/usage", { token: key })).json;

describe("GET /api/health", () => {
  test("reports the database as connected", async () => {
    const { status, json } = await api("GET", "/api/health");
    assert.equal(status, 200);
    assert.deepEqual(json, { status: "ok", database: "connected" });
  });
});

describe("POST /admin/keys", () => {
  test("creates a key and stores only its hash", async () => {
    const created = await newKey(5);
    assert.match(created.key, /^gw_/);
    assert.equal(created.limitInr, 5);
    const stored = await mongo.db(DB_NAME).collection("keys").findOne({ _id: created.id });
    assert.ok(!JSON.stringify(stored).includes(created.key));
  });

  test("needs the admin token", async () => {
    const body = { name: "x", limitInr: 1 };
    const { key } = await newKey();
    for (const token of [undefined, "wrong", key]) {
      assert.equal((await api("POST", "/admin/keys", { token, body })).status, 401);
    }
  });

  for (const body of [
    null,
    {},
    { name: "", limitInr: 1 },
    { name: "x" },
    { name: "x", limitInr: 0 },
    { name: "x", limitInr: -1 },
    { name: "x", limitInr: "5" },
    { name: "x", limitInr: 100_001 },
  ]) {
    test(`rejects ${JSON.stringify(body)}`, async () => {
      assert.equal((await api("POST", "/admin/keys", { token: ADMIN, body })).status, 400);
    });
  }
});

describe("POST /v1/chat/completions", () => {
  test("answers through Gemini", async () => {
    const { key } = await newKey();
    const { status, json, provider } = await chat(key);
    assert.equal(status, 200);
    assert.equal(provider, "gemini");
    assert.equal(json.object, "chat.completion");
    assert.deepEqual(json.choices[0].message, { role: "assistant", content: "hi from gemini" });
    assert.deepEqual(json.usage, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 });
    assert.deepEqual(providersCalled(), ["gemini"]);
  });

  test("rejects missing, unknown and admin tokens without calling a provider", async () => {
    for (const token of [undefined, "gw_unknown", ADMIN]) {
      assert.equal((await chat(token)).status, 401);
    }
    assert.deepEqual(providersCalled(), []);
  });

  const messages = [{ role: "user", content: "hi" }];
  for (const [name, request] of [
    ["invalid JSON", { raw: "{bad" }],
    ["no messages", { body: {} }],
    ["empty messages", { body: { messages: [] } }],
    ["an unknown role", { body: { messages: [{ role: "boss", content: "hi" }] } }],
    ["non-text content", { body: { messages: [{ role: "user", content: 5 }] } }],
    ["streaming", { body: { messages, stream: true } }],
    ["a chosen model", { body: { messages, model: "gpt-4" } }],
    ["an unsupported field", { body: { messages, temperature: 1 } }],
    ["zero max_tokens", { body: { messages, max_tokens: 0 } }],
    ["too many max_tokens", { body: { messages, max_tokens: 4097 } }],
  ]) {
    test(`rejects ${name} without calling a provider`, async () => {
      const { key } = await newKey();
      const { status } = await api("POST", "/v1/chat/completions", { token: key, ...request });
      assert.equal(status, 400);
      assert.deepEqual(providersCalled(), []);
    });
  }

  test("falls back to OpenAI when Gemini fails", async () => {
    const { key } = await newKey();
    const { status, provider } = await chat(key, "gemini fails");
    assert.equal(status, 200);
    assert.equal(provider, "openai");
    assert.deepEqual(providersCalled(), ["gemini", "openai"]);
  });

  test("returns 502 when both fail, charges nothing and hides provider details", async () => {
    const { key } = await newKey();
    const { status, text } = await chat(key, "all fail");
    assert.equal(status, 502);
    assert.ok(!text.includes("secret provider detail"));
    const { spentInr, reservedInr, recentRequests } = await usage(key);
    assert.deepEqual([spentInr, reservedInr], [0, 0]);
    assert.equal(recentRequests[0].status, "error");
  });

  test("returns 400 when both providers reject the request", async () => {
    const { key } = await newKey();
    assert.equal((await chat(key, "all reject")).status, 400);
  });
});

describe("budgets", () => {
  // A one-word request with max_tokens 100 reserves about 0.105 INR, at GPT-4o's
  // price because the fallback might answer.
  test("returns 402 without calling a provider when over budget", async () => {
    const { key } = await newKey(0.01);
    assert.equal((await chat(key)).status, 402);
    assert.deepEqual(providersCalled(), []);
  });

  test("a smaller max_tokens can still fit", async () => {
    const { key } = await newKey(0.02);
    assert.equal((await chat(key)).status, 402);
    assert.equal((await chat(key, "hello", { max_tokens: 10 })).status, 200);
  });

  test("spending uses up the budget until the key is blocked", async () => {
    const { key } = await newKey(0.1075);
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await chat(key)).status);
    assert.deepEqual(statuses, [200, 200, 402, 402]);
  });

  test("simultaneous requests cannot overspend", async () => {
    const { key } = await newKey(0.22); // Room for 2 reservations.
    const results = await Promise.all(Array.from({ length: 10 }, () => chat(key)));
    const count = (status) => results.filter((r) => r.status === status).length;
    assert.deepEqual([count(200), count(402)], [2, 8]);
    assert.equal(providersCalled().length, 2);
  });
});

describe("GET /usage", () => {
  test("shows spend and requests, priced per model", async () => {
    const { key } = await newKey();
    await chat(key);
    await chat(key, "gemini fails");
    const { spentInr, reservedInr, recentRequests } = await usage(key);
    assert.equal(spentInr, 0.00905); // 0.00155 for Gemini + 0.0075 for OpenAI.
    assert.equal(reservedInr, 0);
    assert.deepEqual(
      recentRequests.map((r) => [r.provider, r.tokensIn, r.tokensOut, r.costInr]),
      [["openai", 10, 5, 0.0075], ["gemini", 10, 5, 0.00155]],
    );
  });

  test("an admin can look up any key by id", async () => {
    const { id } = await newKey();
    const found = await api("GET", `/usage?key=${id}`, { token: ADMIN });
    assert.equal(found.status, 200);
    assert.equal(found.json.id, id);
    assert.equal((await api("GET", "/usage?key=key_none", { token: ADMIN })).status, 404);
    assert.equal((await api("GET", "/usage", { token: ADMIN })).status, 400);
  });

  test("a key cannot see another key's usage", async () => {
    const [mine, other] = [await newKey(), await newKey()];
    const { status, text } = await api("GET", `/usage?key=${other.id}`, { token: mine.key });
    assert.equal(status, 403);
    assert.ok(!text.includes(other.id));
  });

  test("rejects missing and unknown tokens", async () => {
    for (const token of [undefined, "gw_unknown"]) {
      assert.equal((await api("GET", "/usage", { token })).status, 401);
    }
  });
});

describe("when MongoDB is down", () => {
  test("every endpoint returns 503 and no provider is called", async () => {
    // Nothing listens on port 1.
    const broken = await startGateway("mongodb://127.0.0.1:1");
    try {
      const { url } = broken;
      const results = await Promise.all([
        api("GET", "/api/health", { url }),
        api("GET", "/usage", { url, token: "gw_x" }),
        api("POST", "/admin/keys", { url, token: ADMIN, body: { name: "x", limitInr: 1 } }),
        api("POST", "/v1/chat/completions", { url, token: "gw_x", body: {} }),
      ]);
      assert.deepEqual(results.map((r) => r.status), [503, 503, 503, 503]);
      assert.ok(!broken.output.includes("FAKE_PROVIDER"));
    } finally {
      await broken.stop();
    }
  });
});
