"use client";

import { useState, type FormEvent } from "react";
import styles from "./page.module.css";

type Usage = {
  limitInr: number;
  spentInr: number;
  recentRequests: { provider: string | null; costInr: number }[];
};

type Result =
  | { kind: "answer"; text: string; provider: string; tokens: string; cost?: number }
  | { kind: "error"; status: number; message: string };

const formatInr = (inr: number) => `₹${inr.toFixed(inr < 1 ? 5 : 2)}`;

// Talks to this site's own API. The key stays in this page's memory only:
// it is never saved in the browser.
export default function TryIt() {
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("Explain an LLM gateway in one sentence.");
  const [maxTokens, setMaxTokens] = useState(200);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);

  const authHeader = { Authorization: `Bearer ${key.trim()}` };

  async function loadUsage() {
    const response = await fetch("/usage", { headers: authHeader });
    if (!response.ok) return null;
    const data: Usage = await response.json();
    setUsage(data);
    return data;
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const response = await fetch("/v1/chat/completions", {
        method: "POST",
        headers: { ...authHeader, "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: message }],
          max_tokens: maxTokens,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setResult({
          kind: "error",
          status: response.status,
          message: data?.error?.message ?? "Unexpected response",
        });
        await loadUsage();
        return;
      }
      const latest = await loadUsage();
      setResult({
        kind: "answer",
        text: data.choices[0].message.content || "(empty answer)",
        provider: response.headers.get("x-gateway-provider") ?? "unknown",
        tokens: `${data.usage.prompt_tokens} in, ${data.usage.completion_tokens} out`,
        cost: latest?.recentRequests[0]?.costInr,
      });
    } catch {
      setResult({ kind: "error", status: 0, message: "Could not reach the gateway" });
    } finally {
      setBusy(false);
    }
  }

  const used = usage ? Math.min(100, (usage.spentInr / usage.limitInr) * 100) : 0;

  return (
    <form className={styles.tryIt} onSubmit={send}>
      <label>
        <span>Gateway key</span>
        <input
          type="password"
          placeholder="gw_..."
          value={key}
          onChange={(e) => setKey(e.target.value)}
          autoComplete="off"
          required
        />
      </label>
      <label>
        <span>Message</span>
        <textarea
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
        />
      </label>
      <div className={styles.formRow}>
        <label className={styles.inline}>
          <span>max_tokens</span>
          <select value={maxTokens} onChange={(e) => setMaxTokens(Number(e.target.value))}>
            {[50, 200, 500, 1024].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <button className={styles.button} disabled={busy || !key.trim()}>
          {busy ? "Sending…" : "Send"}
        </button>
      </div>

      {result?.kind === "answer" && (
        <div className={styles.answer}>
          <p>{result.text}</p>
          <small>
            via {result.provider} · {result.tokens} tokens
            {result.cost !== undefined && ` · ${formatInr(result.cost)}`}
          </small>
        </div>
      )}
      {result?.kind === "error" && (
        <div className={`${styles.answer} ${styles.error}`}>
          <p>
            {result.status > 0 && <strong>{result.status} </strong>}
            {result.message}
          </p>
        </div>
      )}

      {usage && (
        <div className={styles.meter}>
          <div className={styles.meterBar}>
            <div style={{ width: `${used}%` }} />
          </div>
          <small>
            {formatInr(usage.spentInr)} spent of {formatInr(usage.limitInr)}
          </small>
        </div>
      )}
    </form>
  );
}
