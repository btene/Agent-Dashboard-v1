// Scheduler, run reporting (ingest), starter agents, and the monitor/feed runners.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { createStore } from '../server/store.js';
import { parseFeed } from '../server/runners/feed.js';

let server, base, target, ctx;

before(async () => {
  process.env.SCHEDULE_TZ = 'UTC';
  ctx = createApp({ store: createStore({ persist: false }), seed: true, schedule: false });
  server = ctx.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}/api/v1`;
  target = http.createServer((req, res) => {
    if (req.url === '/ok') return res.writeHead(200).end('ok');
    if (req.url === '/broken') return res.writeHead(500).end('nope');
    if (req.url === '/feed') {
      res.writeHead(200, { 'content-type': 'application/rss+xml' });
      return res.end(`<?xml version="1.0"?><rss><channel><title>T</title>
        <item><title><![CDATA[First & best]]></title><link>https://a.example/1</link><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate></item>
        <item><title>Second &amp; more</title><link>https://a.example/2</link></item></channel></rss>`);
    }
    res.writeHead(404).end();
  }).listen(0);
  await new Promise((r) => target.once('listening', r));
});
after(() => { server.close(); target.close(); delete process.env.SCHEDULE_TZ; });

const call = async (path, { method = 'GET', body, headers = {} } = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};

test('starter agents are installed once, with tokens and schedules', async () => {
  const agents = (await call('/agents')).body;
  const ids = agents.map((a) => a.starterId).sort();
  assert.deepEqual(ids, ['email-drafter', 'external-example', 'morning-briefing', 'research-assistant', 'tech-news', 'website-monitor']);
  assert.ok(agents.every((a) => a.ingestToken && a.ingestToken.length > 20));
  const monitor = agents.find((a) => a.starterId === 'website-monitor');
  assert.equal(monitor.schedule.cron, '*/15 * * * *');
  assert.ok(monitor.schedule.nextRunAt);
  // Installing again adds nothing.
  assert.deepEqual((await call('/starter-agents', { method: 'POST', body: {} })).body, []);
});

test('external agents report runs with their token', async () => {
  const ext = (await call('/agents')).body.find((a) => a.runner === 'external');
  const url = `/ingest/${ext.id}`;

  assert.equal((await call(url, { method: 'POST', body: { output: 'x' } })).status, 401);
  assert.equal((await call(url, { method: 'POST', body: { output: 'x' }, headers: { 'x-agent-token': 'wrong' } })).status, 401);

  const ok = await call(`${url}?token=${ext.ingestToken}`, {
    method: 'POST',
    body: { status: 'success', input: 'lead list', output: { found: 12 }, durationMs: 4200, tokensIn: 100, tokensOut: 50, costUsd: 0.02, externalId: 'zap-1', logs: ['step 1', { level: 'warn', msg: 'slow' }] },
  });
  assert.equal(ok.status, 201);
  const run = (await call(`/runs/${ok.body.id}`)).body;
  assert.equal(run.status, 'succeeded');
  assert.equal(run.trigger, 'external');
  assert.match(run.output, /"found": 12/);
  assert.equal(run.durationMs, 4200);
  assert.equal(run.logs.length, 2);

  // Same externalId is de-duplicated (safe retries).
  const again = await call(url, { method: 'POST', body: { output: 'x', externalId: 'zap-1' }, headers: { authorization: `Bearer ${ext.ingestToken}` } });
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);

  // Form-encoded (what many no-code tools send) + failure.
  const form = await fetch(`${base}${url}?token=${ext.ingestToken}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'success=false&error=Timeout%20calling%20CRM' });
  const formBody = await form.json();
  assert.equal(form.status, 201);
  assert.equal(formBody.status, 'failed');

  const stats = (await call(`/analytics?days=1&agentId=${ext.id}`)).body;
  assert.equal(stats.totals.runs, 2);
  assert.equal(stats.totals.failed, 1);

  // External agents can't be started from the dashboard.
  assert.equal((await call(`/agents/${ext.id}/runs`, { method: 'POST', body: {} })).status, 400);

  // Regenerating the token invalidates the old one.
  const { ingestToken } = (await call(`/agents/${ext.id}/ingest-token`, { method: 'POST' })).body;
  assert.notEqual(ingestToken, ext.ingestToken);
  assert.equal((await call(`${url}?token=${ext.ingestToken}`, { method: 'POST', body: {} })).status, 401);
});

test('schedule validation', async () => {
  const a = (await call('/agents', { method: 'POST', body: { name: 'S', runner: 'mock', schedule: { enabled: true, cron: 'nope' } } }));
  assert.equal(a.status, 400);
  assert.match(a.body.error, /Invalid schedule/);
});

test('scheduler starts due agents once per minute', async () => {
  const agent = (await call('/agents', { method: 'POST', body: { name: 'Every5', runner: 'mock', config: { latencyMs: 10, failureRate: 0 }, schedule: { enabled: true, cron: '*/5 * * * *', input: 'scheduled hi' } } })).body;
  const t = new Date('2026-12-21T10:05:10Z');
  const fired = ctx.scheduler.tick(t).filter((r) => r.agentId === agent.id);
  assert.equal(fired.length, 1);
  assert.equal(fired[0].trigger, 'schedule');
  assert.equal(fired[0].input, 'scheduled hi');
  assert.equal(ctx.scheduler.tick(new Date('2026-12-21T10:05:40Z')).filter((r) => r.agentId === agent.id).length, 0); // same minute
  assert.equal(ctx.scheduler.tick(new Date('2026-12-21T10:06:00Z')).filter((r) => r.agentId === agent.id).length, 0); // not due
});

test('scheduler waits for an API key instead of failing Claude agents', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const briefing = (await call('/agents')).body.find((a) => a.starterId === 'morning-briefing');
  assert.equal(briefing.schedule.enabled, true);
  assert.match(briefing.schedule.blocked, /ANTHROPIC_API_KEY/);
  const fired = ctx.scheduler.tick(new Date('2026-12-21T08:00:00Z')); // Monday 08:00 UTC
  assert.equal(fired.filter((r) => r.agentId === briefing.id).length, 0);
});

test('monitor runner checks URLs for real', async () => {
  const port = target.address().port;
  const up = (await call('/agents', { method: 'POST', body: { name: 'M', runner: 'monitor', config: { urls: `http://localhost:${port}/ok` } } })).body;
  const good = (await call(`/agents/${up.id}/runs`, { method: 'POST', body: { wait: true } })).body;
  assert.equal(good.status, 'succeeded');
  assert.match(good.output, /1\/1 healthy/);

  const bad = (await call(`/agents/${up.id}/runs`, { method: 'POST', body: { wait: true, input: `http://localhost:${port}/ok\nhttp://localhost:${port}/broken` } })).body;
  assert.equal(bad.status, 'failed');
  assert.match(bad.error, /1\/2 healthy/);
});

test('feed runner reads RSS', async () => {
  assert.deepEqual(parseFeed('<feed><entry><title>A</title><link href="https://x/1"/><updated>2026</updated></entry></feed>'), [{ title: 'A', link: 'https://x/1', date: '2026' }]);
  const port = target.address().port;
  const f = (await call('/agents', { method: 'POST', body: { name: 'F', runner: 'feed', config: { url: `http://localhost:${port}/feed`, maxItems: 5 } } })).body;
  const run = (await call(`/agents/${f.id}/runs`, { method: 'POST', body: { wait: true } })).body;
  assert.equal(run.status, 'succeeded');
  assert.match(run.output, /1\. First & best/);
  assert.match(run.output, /2\. Second & more/);
});
