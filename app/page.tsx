export default function Home() {
  return (
    <main>
      <h1>LLM Gateway</h1>
      <p>API only. Endpoints:</p>
      <ul>
        <li>POST /v1/chat/completions</li>
        <li>GET /usage</li>
        <li>POST /admin/keys</li>
        <li>GET /api/health</li>
      </ul>
    </main>
  );
}
