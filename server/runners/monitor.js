// Checks that websites / APIs are up. Real data with no API keys needed.
// Config: { urls: "one per line", timeoutMs, maxLatencyMs }
// The run fails if any URL is down, returns a bad status, or is too slow.
function parseUrls(urls) {
  return (Array.isArray(urls) ? urls : String(urls || '').split(/[\n,]/)).map((u) => u.trim()).filter(Boolean);
}

export default {
  type: 'monitor',
  label: 'Website / API monitor',
  description: 'Checks that each URL responds with a healthy status, and how fast. No API keys needed.',
  configFields: [
    { key: 'urls', label: 'URLs to check (one per line)', type: 'textarea', required: true, placeholder: 'https://example.com\nhttps://api.example.com/health' },
    { key: 'maxLatencyMs', label: 'Alert if slower than (ms)', type: 'number', default: 5000 },
    { key: 'timeoutMs', label: 'Timeout per URL (ms)', type: 'number', default: 10000 },
  ],
  async run({ agent, input, log, signal }) {
    const { timeoutMs = 10000, maxLatencyMs = 5000 } = agent.config || {};
    // Input, when given, overrides the configured list for a one-off check.
    const urls = parseUrls(input?.trim() ? input : agent.config?.urls);
    if (!urls.length) throw new Error('No URLs configured');

    const results = await Promise.all(urls.map(async (url) => {
      const started = Date.now();
      try {
        const res = await fetch(url, {
          redirect: 'follow',
          signal: AbortSignal.any([AbortSignal.timeout(Number(timeoutMs) || 10000), ...(signal ? [signal] : [])]),
          headers: { 'user-agent': 'AgentDashboard-Monitor/1.0' },
        });
        await res.body?.cancel();
        const ms = Date.now() - started;
        const ok = res.ok && ms <= maxLatencyMs;
        log(ok ? 'info' : 'warn', `${res.status} ${url} (${ms} ms)`);
        return { url, ok, status: res.status, ms, problem: !res.ok ? `HTTP ${res.status}` : ms > maxLatencyMs ? 'slow' : null };
      } catch (err) {
        const ms = Date.now() - started;
        log('error', `DOWN ${url}: ${err.cause?.code || err.message}`);
        return { url, ok: false, status: null, ms, problem: err.name === 'TimeoutError' ? 'timeout' : (err.cause?.code || err.message) };
      }
    }));

    const down = results.filter((r) => !r.ok);
    const lines = results.map((r) => `${r.ok ? '✅' : '❌'} ${r.url} — ${r.status ?? '—'} in ${r.ms} ms${r.problem ? ` (${r.problem})` : ''}`);
    const summary = `${results.length - down.length}/${results.length} healthy`;
    if (down.length) throw new Error(`${summary}\n${lines.join('\n')}`);
    return { output: `${summary}\n\n${lines.join('\n')}` };
  },
};
