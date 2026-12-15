import { gemini } from "@/lib/llm/api/gemini";
import { openai } from "@/lib/llm/api/openai";
import styles from "./page.module.css";
import TryIt from "./try-it";

const REPO = "https://github.com/sumitksr/RentOk";

const problems = [
  ["Shared provider keys", "One leaked key lets anyone spend the company's money."],
  ["No spending cap", "A bug in a loop can run up a large bill overnight."],
  ["No idea who spent what", "Every team's usage lands on one provider bill."],
  ["One provider, one outage", "When the provider goes down, every app goes down with it."],
];

const steps = [
  ["Check the key", "Hashed and looked up. Unknown key: 401."],
  ["Check the request", "Only known fields are accepted. Anything else: 400."],
  ["Reserve the budget", "The worst-case cost is held in one atomic update. Doesn't fit: 402, no provider called."],
  ["Call the LLM", "Gemini first. Any failure moves on to OpenAI. Both fail: 502."],
  ["Charge and log", "The reservation becomes the actual cost, and the usage log gets one entry."],
  ["Answer", "Same shape as OpenAI's chat completion, plus a header naming the provider."],
];

const rules = [
  "Callers only ever see gateway keys. Provider keys live in server settings, not in the code.",
  "Gateway keys are stored as SHA-256 hashes and shown only once.",
  "The budget check and the reservation are one atomic update, so simultaneous requests cannot overspend.",
  "A request that might exceed the budget is refused before any provider is called.",
  "A reservation left by a crash frees itself after 120 seconds.",
  "If the database is unreachable, every request is refused: no budget check, no call.",
  "Prompts and answers are never stored. The log keeps tokens, cost, model and time.",
  "Provider error details stay in server logs and never reach the caller.",
];

const endpoints = [
  ["POST", "/v1/chat/completions", "Gateway key", "Call an LLM"],
  ["GET", "/usage", "Gateway key", "That key's own spend and last 20 requests"],
  ["GET", "/usage?key=<id>", "Admin", "Any key's spend"],
  ["POST", "/admin/keys", "Admin", "Create a key with a rupee limit"],
  ["GET", "/api/health", "None", "Database connection check"],
];

const status: [string, string, string][] = [
  ["done", "Proxy with fallback", "Gemini, then OpenAI. One attempt each."],
  ["done", "Virtual keys", "Created by an admin, stored as hashes."],
  ["done", "Rupee budgets", "Atomic reservations, tested with simultaneous requests."],
  ["done", "Usage and spend log", "Every request that reached a provider, in MongoDB."],
  ["done", "Deployed", "Next.js on Vercel, MongoDB Atlas."],
  ["done", "Tests", "50 automated tests, including every endpoint."],
  ["not built", "Streaming", "Non-streaming keeps cost accounting exact."],
  ["not built", "Key revocation and monthly resets", "Not required for the core."],
  ["not built", "Caching and rate limiting", "Left out on purpose. See DECISIONS.md."],
];

const curl = `curl https://llm-gateway.sumitksr.xyz/v1/chat/completions \\
  -H "Authorization: Bearer gw_..." \\
  -H "Content-Type: application/json" \\
  -d '{"messages": [{"role": "user", "content": "Say hello"}]}'`;

export default function Home() {
  return (
    <main className={styles.page}>
      <header className={styles.nav}>
        <strong>LLM Gateway</strong>
        <nav>
          <a href="#how">How it works</a>
          <a href="#rules">Rules</a>
          <a href="#api">API</a>
          <a href="#try">Try it</a>
        </nav>
      </header>

      <section className={styles.hero}>
        <p className={styles.eyebrow}>RentOk · Backend intern take-home</p>
        <h1>One key per app. One budget per key.</h1>
        <p className={styles.lead}>
          A small gateway between apps and LLM providers. Every request is checked
          against its key&apos;s rupee budget before a provider is called, and every
          rupee spent is logged.
        </p>
        <div className={styles.actions}>
          <a className={styles.button} href="#try">Try it</a>
          <a className={styles.buttonGhost} href={REPO}>Source on GitHub</a>
        </div>
      </section>

      <section>
        <h2>The problem</h2>
        <div className={styles.grid}>
          {problems.map(([title, text]) => (
            <div key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="how">
        <h2>How a request works</h2>
        <ol className={styles.steps}>
          {steps.map(([title, text]) => (
            <li key={title}>
              <strong>{title}</strong>
              <span>{text}</span>
            </li>
          ))}
        </ol>
        <pre className={styles.code}>{curl}</pre>
      </section>

      <section id="rules">
        <h2>Rules the gateway enforces</h2>
        <ul className={styles.rules}>
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Providers</h2>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Order</th>
              <th>Model</th>
              <th>Input, per 1M tokens</th>
              <th>Output, per 1M tokens</th>
            </tr>
          </thead>
          <tbody>
            {[gemini, openai].map((api, i) => (
              <tr key={api.name}>
                <td>{i === 0 ? "1 · Primary" : "2 · Fallback"}</td>
                <td><code>{api.model}</code></td>
                <td>${api.pricing.inputUsdPerMillion}</td>
                <td>${api.pricing.outputUsdPerMillion}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={styles.note}>
          Costs are converted at a fixed ₹100 per USD and stored in whole micro-rupees.
        </p>
      </section>

      <section id="api">
        <h2>API</h2>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Endpoint</th>
              <th>Token</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            {endpoints.map(([method, path, token, purpose]) => (
              <tr key={method + path}>
                <td><code>{method} {path}</code></td>
                <td>{token}</td>
                <td>{purpose}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section id="try">
        <h2>Try it</h2>
        <p className={styles.tryNote}>
          Needs a gateway key. Each request is charged to that key&apos;s budget.
        </p>
        <TryIt />
      </section>

      <section>
        <h2>Status</h2>
        <ul className={styles.status}>
          {status.map(([state, title, text]) => (
            <li key={title}>
              <span className={state === "done" ? styles.done : styles.notBuilt}>
                {state}
              </span>
              <div>
                <strong>{title}</strong>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <footer className={styles.footer}>
        <p>Built by Sumit Kumar for the RentOk backend intern take-home.</p>
        <a href={REPO}>Source on GitHub</a>
      </footer>
    </main>
  );
}
