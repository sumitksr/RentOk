// Loaded into the test server before Next.js starts. Replaces calls to the real
// providers, so tests are free, repeatable and work offline.
// The last message's text chooses what happens.
const realFetch = globalThis.fetch;
const HOSTS = {
  "generativelanguage.googleapis.com": "gemini",
  "api.openai.com": "openai",
};

globalThis.fetch = async (input, init) => {
  const provider = HOSTS[new URL(input?.url ?? input).hostname];
  if (!provider) return realFetch(input, init);

  // The tests count these lines to know which providers were called.
  console.log(`FAKE_PROVIDER ${provider}`);
  const text = JSON.parse(init.body).messages.at(-1).content;
  // Long enough for simultaneous requests to overlap.
  await new Promise((resolve) => setTimeout(resolve, 300));

  if (text === "all fail" || (text === "gemini fails" && provider === "gemini")) {
    return new Response("secret provider detail", { status: 500 });
  }
  if (text === "all reject") return new Response("bad", { status: 400 });
  return Response.json({
    choices: [{ message: { content: `hi from ${provider}` }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
};
