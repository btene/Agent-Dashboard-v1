// "Send runs from anywhere": the ingest URL + ready-to-paste snippets for an
// agent that runs outside the dashboard (or any agent, for extra reporting).
import { useState } from 'react';
import { api } from '../lib/api.js';

function CopyButton({ text }) {
  const [done, setDone] = useState(false);
  return (
    <button className="btn sm" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked */ }
    }}>{done ? '✓ Copied' : 'Copy'}</button>
  );
}

const TABS = ['curl', 'JavaScript', 'Python', 'n8n / Zapier / Make'];

export default function ReportPanel({ agent, onTokenChange }) {
  const [tab, setTab] = useState('curl');
  const [show, setShow] = useState(false);
  const url = `${window.location.origin}/api/v1/ingest/${agent.id}?token=${agent.ingestToken}`;
  const masked = url.replace(agent.ingestToken, '•'.repeat(12));

  const body = `{"status": "succeeded", "input": "what the agent was asked", "output": "what it produced", "durationMs": 4200, "tokensIn": 1200, "tokensOut": 300, "costUsd": 0.01}`;
  const snippets = {
    curl: `curl -X POST '${url}' \\
  -H 'content-type: application/json' \\
  -d '${body}'`,
    JavaScript: `const started = Date.now();
let status = 'succeeded', output, error;
try {
  output = await runMyAgent(input);        // your existing code
} catch (e) {
  status = 'failed'; error = String(e);
}
await fetch('${url}', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ status, input, output, error, durationMs: Date.now() - started }),
});`,
    Python: `import time, requests

started = time.time()
try:
    output, status, error = run_my_agent(user_input), "succeeded", None   # your existing code
except Exception as e:
    output, status, error = None, "failed", str(e)

requests.post("${url}", json={
    "status": status, "input": user_input, "output": output, "error": error,
    "durationMs": int((time.time() - started) * 1000),
})`,
    'n8n / Zapier / Make': `Add a final step to your workflow:

  n8n     →  "HTTP Request" node
  Zapier  →  "Webhooks by Zapier" → POST
  Make    →  "HTTP" → "Make a request"

Method: POST
URL:    ${url}
Body (JSON or form fields):
  status   = succeeded  (or failed)
  input    = <the trigger data>
  output   = <the result of your workflow>
  error    = <error message, if it failed>

Optional: durationMs, tokensIn, tokensOut, costUsd,
externalId (the execution ID — makes retries safe).`,
  };

  async function regenerate() {
    if (!window.confirm('Create a new report URL? The old one stops working immediately.')) return;
    const { ingestToken } = await api(`/agents/${agent.id}/ingest-token`, { method: 'POST' });
    onTokenChange?.(ingestToken);
  }

  return (
    <div className="card card-pad stack">
      <div>
        <h2>Report runs from anywhere</h2>
        <p className="text-2" style={{ margin: '4px 0 0' }}>
          {agent.runner === 'external'
            ? 'This agent runs outside the dashboard. Send each result to this URL and it appears here live, in Run history and in Analytics.'
            : 'If this agent also runs outside the dashboard, send those results to this URL so Analytics sees every run.'}
        </p>
      </div>
      <div className="row">
        <code className="code-block" style={{ flex: 1, minWidth: 0, overflowX: 'auto', whiteSpace: 'nowrap', padding: '8px 10px' }}>{show ? url : masked}</code>
        <button className="btn sm" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
        <CopyButton text={url} />
      </div>
      <p className="muted small" style={{ margin: 0 }}>The URL contains this agent's secret token — treat it like a password. It can only add runs to this one agent.</p>
      <div className="row">
        <div className="segmented" role="tablist">
          {TABS.map((t) => <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        <span className="spacer" />
        <CopyButton text={snippets[tab]} />
      </div>
      <pre className="code-block">{show ? snippets[tab] : snippets[tab].replaceAll(agent.ingestToken, '•'.repeat(12))}</pre>
      <div><button className="btn sm danger" onClick={regenerate}>New URL (revoke this one)</button></div>
    </div>
  );
}
