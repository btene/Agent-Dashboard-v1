// Phase 5: the strategy memo is generated from graded evidence only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOpportunities } from '../signals/opportunities.js';
import { processRows } from '../signals/pipeline.js';
import { parseCsv } from '../signals/csv.js';
import { generateSyntheticCsv } from '../signals/synthetic.js';
import { renderMemo, scoreBets, BETS, MIN_BET_USERS } from '../signals/memo.js';

const NOW = Date.parse('2026-12-18T00:00:00Z');
const demo = (() => {
  const { header, records } = parseCsv(generateSyntheticCsv({ now: NOW }));
  const { signals } = processRows({ header, records, source: 'support', salt: 'test', existing: [], now: NOW, synthetic: true });
  return buildOpportunities(signals, { now: NOW, includeSynthetic: true });
})();

test('memo with no data says so and ranks nothing', () => {
  const md = renderMemo({ generatedAt: '2026-12-22T00:00:00Z', includesSynthetic: false, opportunities: [], headline: {} });
  assert.match(md, /There is no graded evidence yet/);
  assert.match(md, /_Unknown: no graded reports._/);
  assert.match(md, /No bet has enough evidence to be #1 yet/);
  assert.doesNotMatch(md, /Keep: top 3/);
});

test('every bet category exists and each category belongs to at most one bet', () => {
  const seen = new Set();
  for (const b of BETS) for (const c of b.categories) { assert.ok(!seen.has(c), c); seen.add(c); }
  for (const b of BETS) for (const k of ['claim', 'prototype', 'metric', 'experiment', 'killIf']) assert.ok(b[k], `${b.id}.${k}`);
});

test('bets under the user minimum are never ranked, however strong their grade', () => {
  const bets = scoreBets(demo);
  const privacy = bets.find((b) => b.id === 'privacy');
  assert.ok(privacy.users > 0 && privacy.users < MIN_BET_USERS);
  assert.equal(privacy.ranked, false);
  const rankedIdx = bets.map((b) => b.ranked);
  assert.deepEqual(rankedIdx, [...rankedIdx].sort((a, b) => b - a), 'ranked bets come first');
});

test('demo memo is bannered, links only to real clusters and carries no user text', () => {
  const md = renderMemo(demo);
  assert.match(md, /SYNTHETIC DEMO DATA/);
  const ids = new Set(demo.opportunities.map((o) => o.id));
  const links = [...md.matchAll(/report\.html#(c_[0-9a-f]+)/g)].map((m) => m[1]);
  assert.ok(links.length > 5);
  for (const id of links) assert.ok(ids.has(id), id);
  for (const o of demo.opportunities) for (const q of o.quotes) assert.ok(!md.includes(q.text.slice(0, 40)), 'quote leaked');
  assert.match(md, /Not yet: insufficient evidence/);
  assert.match(md, /won't-fix/);
  assert.match(md, /with only \d+ users because of/, 'outrank explanations carried through');
});
