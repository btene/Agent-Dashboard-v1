// Phase 3: API over opportunities, research call list, static report.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { createStore } from '../server/store.js';
import { generateSyntheticCsv } from '../signals/synthetic.js';
import { runIngest } from '../signals/pipeline.js';
import { runGrade } from '../signals/opportunities.js';
import { buildResearchList } from '../signals/research.js';
import { renderReport, breakdowns } from '../signals/report.js';

const NOW = Date.parse('2026-12-18T00:00:00Z');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-test-'));
let server; let base; let result;
const saved = { DATA_DIR: process.env.DATA_DIR, SIGNALS_DIR: process.env.SIGNALS_DIR };

before(async () => {
  process.env.DATA_DIR = tmp;
  delete process.env.SIGNALS_DIR;
  const demoDir = path.join(tmp, 'signals-demo');
  fs.mkdirSync(demoDir, { recursive: true });
  const file = path.join(demoDir, 'demo.csv');
  fs.writeFileSync(file, generateSyntheticCsv({ now: NOW }));
  runIngest({ file, synthetic: true, dir: demoDir, now: NOW });
  result = runGrade({ dir: demoDir, includeSynthetic: true, now: NOW });
  const { app } = createApp({ store: createStore({ persist: false }), seed: false });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}/api/v1`;
});
after(() => {
  server?.close();
  for (const [k, v] of Object.entries(saved)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
});

const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() }; };

test('real dataset with nothing graded explains how to get started', async () => {
  const { body } = await get('/opportunities');
  assert.equal(body.dataset, 'real');
  assert.equal(body.available, false);
  assert.match(body.hint, /signals:ingest/);
});

test('demo dataset lists opportunities without per-record detail', async () => {
  const { body } = await get('/opportunities?dataset=demo');
  assert.equal(body.available, true);
  assert.equal(body.includesSynthetic, true);
  assert.equal(body.opportunities.length, result.opportunities.length);
  assert.ok(body.opportunities.every((o) => !('records' in o)));
  assert.ok(body.headline.openProblems > 0);
});

test('detail includes records, related grades; unknown id is 404', async () => {
  const first = result.opportunities[0];
  const { body } = await get(`/opportunities/${first.id}?dataset=demo`);
  assert.equal(body.id, first.id);
  assert.equal(body.records.length, first.evidence.reports);
  assert.ok(body.grade.lines.length === 7);
  assert.equal((await get('/opportunities/c_missing?dataset=demo')).status, 404);
});

test('research endpoint returns top open opportunities with five questions each', async () => {
  const { body } = await get('/opportunities/research?dataset=demo&limit=3');
  assert.equal(body.items.length, 3);
  for (const r of body.items) {
    assert.equal(r.questions.length, 5);
    assert.ok(r.killIf && r.validateIf && r.hypothesis && r.recruit);
    assert.ok(!/\byou\b/.test(r.hypothesis), 'hypothesis is about users, not addressed to them');
  }
});

test('manifest advertises the new pages', async () => {
  const { body } = await get('/manifest');
  assert.ok(body.pages.some((p) => p.id === 'opportunities'));
  assert.ok(body.endpoints.research);
});

test('research list never contacts non-consenting users', () => {
  const fake = { opportunities: [{ id: 'x', rank: 1, label: 'L', open: true, category: 'latency', grade: { letter: 'B', total: 60 }, consentedForResearch: 0, evidence: { reports: 10, users: 10 }, segments: {}, plans: {}, platforms: {}, languages: {} }] };
  const [r] = buildResearchList(fake);
  assert.match(r.recruit, /Do not contact them/);
});

test('static report: self-contained, escaped, synthetic banner, every open opportunity drillable', () => {
  const html = renderReport(result);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(!/<script/i.test(html), 'no scripts');
  assert.ok(!/(src|href)="https?:\/\/(?!support\.example\.com)/.test(html), 'no external assets');
  assert.match(html, /SYNTHETIC DEMO DATA/);
  for (const o of result.opportunities.filter((x) => x.open)) assert.ok(html.includes(`<details id="${o.id}">`));
  const evil = { ...result, opportunities: result.opportunities.map((o, i) => (i ? o : { ...o, label: '<img src=x onerror=alert(1)>' })) };
  assert.ok(!renderReport(evil).includes('<img src=x'));
});

test('breakdowns: stage totals cover every problem', () => {
  const b = breakdowns(result.opportunities);
  assert.equal(b.stage.reduce((a, s) => a + s.clusters, 0), result.opportunities.length);
  assert.ok(b.stage.find((s) => s.label === "Won't fix").clusters >= 1, 'the planted won\'t-fix scenario shows up');
});
