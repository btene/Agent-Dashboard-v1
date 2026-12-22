// Phase 4: refresh, snapshots, weekly digest, scheduler, eval gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticCsv } from '../signals/synthetic.js';
import { runRefresh, sourceFromFilename } from '../signals/refresh.js';
import { buildDigest, renderDigestMarkdown, pickPrevious, notify, runDigest, RULES } from '../signals/digest.js';
import { snapshotOf } from '../signals/opportunities.js';
import { createScheduler } from '../server/signalsScheduler.js';
import { evaluate, compareToBaseline, loadBaseline, loadLabels } from '../signals/eval.js';

const DAY = 86400_000;
const NOW = Date.parse('2026-12-21T07:00:00Z'); // a Monday
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'auto-test-'));

// minimal opportunity for digest tests
const opp = (id, extra = {}) => ({
  id, key: id, label: `Problem ${id}`, open: true, stage: 'new', stageNote: null, firstSeen: '2026-12-15T00:00:00Z',
  evidence: { users: 10, reports: 10 }, grade: { total: 50, letter: 'C', trend: { last30: 3 } },
  timeline: Array.from({ length: 13 }, (_, i) => ({ weekStart: `w${i}`, reports: 1 })), appVersionsLast14: {}, ...extra,
});
const result = (opps) => ({ generatedAt: new Date(NOW).toISOString(), includesSynthetic: false, opportunities: opps, headline: { openProblems: opps.length, movedLast30: 0, topCategories: [] } });

test('filename sets the source', () => {
  assert.equal(sourceFromFilename('intercom--2026-12-21.csv'), 'intercom');
  assert.equal(sourceFromFilename('/x/cancel_survey--dec.csv'), 'cancel_survey');
  assert.equal(sourceFromFilename('export.csv'), 'csv');
});

test('refresh ingests the inbox, moves files, grades, writes report and a snapshot; re-run is a no-op', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'inbox', 'support--synthetic.csv'), generateSyntheticCsv({ now: NOW }));
  fs.writeFileSync(path.join(dir, 'inbox', 'broken--x.csv'), 'foo,bar\n1,2\n');
  const r = runRefresh({ dir, now: NOW, includeSynthetic: true });
  assert.equal(r.ingested.find((f) => f.file === 'support--synthetic.csv').inserted > 800, true);
  assert.match(r.ingested.find((f) => f.file === 'broken--x.csv').error, /Missing required column/);
  assert.ok(fs.existsSync(path.join(dir, 'inbox', 'broken--x.csv')), 'failed file stays for retry');
  assert.equal(fs.readdirSync(path.join(dir, 'inbox', 'processed')).length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'report.html')));
  assert.ok(fs.existsSync(path.join(dir, 'history', '2026-12-21.json')));
  const again = runRefresh({ dir, now: NOW + 1000, includeSynthetic: true });
  assert.equal(again.ingested.filter((f) => !f.error).length, 0);
});

test('pickPrevious takes the newest snapshot at least 6 days old', () => {
  const snaps = ['2026-12-10', '2026-12-14', '2026-12-15', '2026-12-20'].map((date) => ({ date, file: date }));
  assert.equal(pickPrevious(snaps, '2026-12-21T07:00:00Z').date, '2026-12-15');
  assert.equal(pickPrevious(snaps.slice(3), '2026-12-21T07:00:00Z'), null);
});

test('digest: quiet week does not alert', () => {
  const cur = result([opp('a'), opp('b')]);
  const d = buildDigest(cur, snapshotOf(cur));
  assert.equal(d.alert, false);
  assert.match(renderDigestMarkdown(d), /No meaningful change/);
});

test('digest: first run only sets a baseline', () => {
  const d = buildDigest(result([opp('a')]), null);
  assert.equal(d.alert, false);
  assert.match(renderDigestMarkdown(d), /First digest/);
});

test('digest: each alert rule fires on its own condition', () => {
  const prev = snapshotOf(result([opp('a'), opp('b'), opp('c', { grade: { total: 52, letter: 'C', trend: { last30: 3 } } }), opp('d'), opp('e')]));
  const spikeTimeline = [...Array.from({ length: 12 }, (_, i) => ({ weekStart: `w${i}`, reports: 2 })), { weekStart: 'w12', reports: 12 }];
  const cur = result([
    opp('a', { timeline: spikeTimeline, appVersionsLast14: { '1.43.0': 9, '1.42.0': 1 }, appVersions: { '1.43.0': 9, '1.42.0': 30 } }),
    opp('b', { appVersionsLast14: { '1.42.0': 30 } }),
    opp('c', { grade: { total: 58, letter: 'B', trend: { last30: 3 } } }),
    opp('d', { stageNote: '3 new open reports …' }),
    opp('e', { stage: 'shipped', open: false }),
    opp('new-big', { evidence: { users: RULES.MIN_USERS, reports: 5 } }),
    opp('new-small', { evidence: { users: RULES.MIN_USERS - 1, reports: 4 } }),
  ]);
  const d = buildDigest(cur, prev);
  assert.equal(d.alert, true);
  assert.deepEqual(d.items.spike.map((i) => i.id), ['a']);
  assert.match(d.items.spike[0].why, /app version 1\.43\.0/);
  const everyone = buildDigest(result([opp('a', { timeline: spikeTimeline, appVersionsLast14: { '1.43.0': 10 } }), opp('b', { appVersionsLast14: { '1.43.0': 40 } })]), prev);
  assert.doesNotMatch(everyone.items.spike[0].why, /app version/, 'a version everyone is on is not blamed');
  assert.deepEqual(d.items.grade_crossed.map((i) => i.id), ['c']);
  assert.deepEqual(d.items.reopened.map((i) => i.id), ['d']);
  assert.deepEqual(d.items.shipped.map((i) => i.id), ['e']);
  assert.deepEqual(d.items.new_problem.map((i) => i.id), ['new-big'], 'small new problems do not alert');
  const md = renderDigestMarkdown(d);
  for (const h of ['New problems', 'Spikes', 'Crossed a grade threshold', 'Reopened after a fix', 'Shipped']) assert.ok(md.includes(h));
  assert.ok(!/“|quote/i.test(md), 'digest carries labels and counts, no user text');
});

test('notify posts only when the digest alerts and a webhook is set', async () => {
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200 }; };
  assert.equal((await notify({ digest: { alert: true }, markdown: 'x' }, { url: undefined, fetchFn })).sent, false);
  assert.equal((await notify({ digest: { alert: false }, markdown: 'x' }, { url: 'https://hook.example', fetchFn })).reason, 'no meaningful change');
  assert.equal((await notify({ digest: { alert: true }, markdown: 'hello' }, { url: 'https://hook.example', fetchFn })).sent, true);
  assert.deepEqual(calls, [{ url: 'https://hook.example', body: { text: 'hello' } }]);
});

test('runDigest writes markdown and json next to the store', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'inbox', 'support--synthetic.csv'), generateSyntheticCsv({ now: NOW - 7 * DAY }));
  runRefresh({ dir, now: NOW - 7 * DAY, includeSynthetic: true });
  runRefresh({ dir, now: NOW, includeSynthetic: true });
  const out = runDigest({ dir });
  assert.ok(fs.existsSync(out.file));
  assert.ok(out.digest.comparedWith.startsWith('2026-12-14'));
  assert.match(out.markdown, /SYNTHETIC/);
});

test('scheduler: refresh once a day after the hour, digest once on the digest day', async () => {
  const dir = tmp();
  const calls = [];
  const s = createScheduler({
    dir, env: { SIGNALS_REFRESH_HOUR: '6', SIGNALS_DIGEST_DAY: '1' }, log: () => {},
    refresh: () => { calls.push('refresh'); return {}; },
    digest: () => { calls.push('digest'); return { file: 'f', digest: { alert: false } }; },
    send: async () => ({ sent: false, reason: 'no meaningful change' }),
  });
  assert.deepEqual(await s.tick(Date.parse('2026-12-21T05:00:00Z')), [], 'before the hour');
  assert.deepEqual(await s.tick(Date.parse('2026-12-21T06:05:00Z')), ['refresh', 'digest'], 'Monday after the hour');
  assert.deepEqual(await s.tick(Date.parse('2026-12-21T09:00:00Z')), [], 'already ran today');
  assert.deepEqual(await s.tick(Date.parse('2026-12-22T06:30:00Z')), ['refresh'], 'Tuesday: refresh only');
  assert.deepEqual(calls, ['refresh', 'digest', 'refresh']);
});

test('eval: labels are valid, metrics are in range, and the committed baseline holds', () => {
  assert.equal(loadLabels().length, 60);
  const r = evaluate();
  for (const v of Object.values(r.metrics)) assert.ok(v >= 0 && v <= 1);
  const cmp = compareToBaseline(r, loadBaseline());
  assert.ok(cmp.ok, `eval regressed: ${JSON.stringify(cmp.regressions)}`);
});

test('eval: gate catches a worse tagger', () => {
  const worse = evaluate(undefined, { tagFn: () => ({ pain: ['other'], kind: 'unclear', severity: 'annoyance', evidence: [] }) });
  const cmp = compareToBaseline(worse, loadBaseline());
  assert.equal(cmp.ok, false);
  assert.ok(cmp.regressions.some((x) => x.metric === 'primary_category_accuracy'));
});
