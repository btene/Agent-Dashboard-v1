import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCsv } from '../signals/csv.js';
import { processRows, runIngest } from '../signals/pipeline.js';
import { clusterSignals, primaryCategory } from '../signals/cluster.js';
import { gradeCluster, distinctUsers, trendOf, WEIGHTS } from '../signals/grade.js';
import { buildOpportunities, clusterStage, excerpt, loadJudgments, runGrade } from '../signals/opportunities.js';
import { generateSyntheticCsv } from '../signals/synthetic.js';

const NOW = Date.parse('2026-12-18T00:00:00Z');
const DAY = 86400_000;
const judgments = loadJudgments();

function signalsFromCsv(csv, opts = {}) {
  const { header, records } = parseCsv(csv);
  return processRows({ header, records, salt: 'test', now: NOW, synthetic: true, ...opts }).signals;
}
let demoCache;
const demo = () => (demoCache ||= signalsFromCsv(generateSyntheticCsv({ now: NOW })));

const sig = (id, text, extra = {}) => ({
  id, text, userKey: `u_${id}`, createdAt: new Date(NOW - 5 * DAY).toISOString(), source: 'support', stage: 'new', plan: 'pro', segment: null,
  platform: 'mac', lang: 'en', duplicateOf: null, synthetic: false,
  tags: { pain: ['latency'], kind: 'bug', severity: 'annoyance', jtbd: 'general_dictation', evidence: [] }, ...extra,
});

test('weights sum to 1', () => {
  assert.equal(Math.round(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) * 1000), 1000);
});

test('primary category prefers the more specific problem', () => {
  assert.equal(primaryCategory(['accuracy', 'personalization']), 'personalization');
  assert.equal(primaryCategory(['latency', 'app_compatibility']), 'app_compatibility');
  assert.equal(primaryCategory([]), 'other');
});

test('distinct users: same user counted once, missing ids count separately', () => {
  const u = distinctUsers([{ userKey: 'a' }, { userKey: 'a' }, { userKey: 'b' }, { userKey: null }, { userKey: null }]);
  assert.deepEqual(u, { users: 4, withKey: 2, anonymous: 2 });
});

test('trend: last 30 days vs per-30-day baseline of the 60 days before', () => {
  const at = (d) => ({ createdAt: new Date(NOW - d * DAY).toISOString() });
  const t = trendOf([at(1), at(2), at(3), at(40), at(70), at(200)], NOW);
  assert.equal(t.last30, 3);
  assert.equal(t.prev60, 2);
  assert.equal(t.baselinePer30, 1);
  assert.equal(t.ratio, 2);
});

test('demo: every planted scenario becomes one cluster with the planted user count', () => {
  const { clusters, praise } = clusterSignals(demo());
  const users = (pred) => clusters.filter(pred).reduce((a, c) => a + distinctUsers(c.members).users, 0);
  assert.equal(users((c) => c.key === 'personalization|names, jargon & dictionary'), 140);
  assert.equal(users((c) => c.key === 'formatting|lists & structure'), 300);
  assert.equal(users((c) => c.key === 'latency|regression after update'), 90);
  assert.equal(users((c) => c.key === 'app_compatibility|vs code'), 45);
  assert.equal(users((c) => c.key === 'privacy|on-device / offline mode'), 4);
  assert.equal(users((c) => c.category === 'editing_commands'), 60);
  assert.equal(users((c) => c.category === 'multilingual'), 35);
  assert.equal(users((c) => c.category === 'other'), 15);
  assert.equal(new Set(praise.map((s) => s.userKey)).size, 50);
});

test('grade: every line has a method and basis; unknown lines carry no score and their weight is redistributed', () => {
  const c = { key: 'latency|*', category: 'latency', members: [sig('a', 'slow'), sig('b', 'slow too')] };
  const g = gradeCluster(c, { now: NOW, judgments, datasetHasChurnSource: false });
  for (const l of g.lines) {
    assert.ok(['measured', 'estimated', 'judgment', 'unknown'].includes(l.method));
    assert.ok(l.basis.length > 20);
    if (l.method === 'unknown') assert.equal(l.score, null);
  }
  assert.equal(g.lines.find((l) => l.component === 'risk').method, 'unknown');
  const sum = g.lines.reduce((a, l) => a + (l.weighted || 0), 0);
  assert.ok(Math.abs(sum - g.raw) < 0.5, `weighted lines ${sum} should add up to raw ${g.raw}`);
  assert.ok(g.confidence < 1, 'two users -> reduced confidence');
});

test('grade: risk is never a dollar figure and is labelled by evidence type', () => {
  const measured = gradeCluster({ key: 'pricing|*', category: 'pricing', members: [sig('a', 'too expensive', { source: 'cancel_survey' })] }, { now: NOW, judgments, datasetHasChurnSource: true });
  assert.equal(measured.lines.find((l) => l.component === 'risk').method, 'measured');
  const est = gradeCluster({ key: 'latency|*', category: 'latency', members: [sig('a', 'so slow I am cancelling my subscription')] }, { now: NOW, judgments, datasetHasChurnSource: true });
  assert.equal(est.lines.find((l) => l.component === 'risk').method, 'estimated');
  for (const g of [measured, est]) assert.ok(!JSON.stringify(g).includes('$'), 'no currency in grades');
});

test('grade: segment is unknown when fewer than 30% of reports have plan/segment', () => {
  const members = [sig('a', 'x', { plan: null }), sig('b', 'y', { plan: null }), sig('c', 'z', { plan: null }), sig('d', 'w', { plan: 'team' })];
  const g = gradeCluster({ key: 'latency|*', category: 'latency', members }, { now: NOW, judgments, datasetHasChurnSource: false });
  assert.equal(g.lines.find((l) => l.component === 'segment').method, 'unknown');
});

test('judgment overrides per cluster replace category defaults and are labelled', () => {
  const j = { ...judgments, clusters: { 'latency|*': { effort: 'S', effortReason: 'Rollback of one commit.' } } };
  const g = gradeCluster({ key: 'latency|*', category: 'latency', members: [sig('a', 'slow')] }, { now: NOW, judgments: j, datasetHasChurnSource: false });
  const effort = g.lines.find((l) => l.component === 'effort');
  assert.equal(effort.score, 100);
  assert.match(effort.basis, /Rollback of one commit\. \[cluster override\]/);
});

test('ranking: small loud clusters that outrank much larger ones carry an explanation', () => {
  const r = buildOpportunities(demo(), { now: NOW, judgments, includeSynthetic: true });
  const open = r.opportunities.filter((o) => o.open);
  for (let i = 0; i < open.length; i++) {
    const biggerBelow = open.slice(i + 1).some((b) => b.evidence.users >= 3 * open[i].evidence.users && b.evidence.users - open[i].evidence.users >= 5);
    if (biggerBelow) assert.ok(open[i].outrankNote, `#${open[i].rank} ${open[i].label} needs an outrank note`);
  }
  const onDevice = open.find((o) => o.key === 'privacy|on-device / offline mode');
  const formatting = open.find((o) => o.key === 'formatting|lists & structure');
  assert.ok(onDevice.rank > formatting.rank, '4 loud users should not beat 300 quiet ones on this data');
});

test('opportunities: regression spike is flagged as moved; reopened fix is detected', () => {
  const r = buildOpportunities(demo(), { now: NOW, judgments, includeSynthetic: true });
  const latency = r.opportunities.find((o) => o.key === 'latency|regression after update');
  assert.ok(latency.movedRecently.some((m) => /first reported in the last 30 days/.test(m)));
  assert.deepEqual(Object.keys(latency.appVersions), ['1.43.0']);
  const vscode = r.opportunities.find((o) => o.key === 'app_compatibility|vs code');
  assert.equal(vscode.open, true);
  assert.match(vscode.stageNote, /possible regression/);
});

test('opportunities: synthetic data is excluded unless asked for', () => {
  const r = buildOpportunities(demo(), { now: NOW, judgments });
  assert.equal(r.opportunities.length, 0);
  assert.equal(r.input.excludedSynthetic, demo().length);
});

test('opportunities: output has no user keys and quotes are short anonymized excerpts', () => {
  const r = buildOpportunities(demo(), { now: NOW, judgments, includeSynthetic: true });
  const blob = JSON.stringify(r);
  assert.ok(!/"userKey"/.test(blob));
  assert.ok(!/syn-user-/.test(blob));
  for (const o of r.opportunities) {
    assert.ok(o.quotes.length >= 1 && o.quotes.length <= 3);
    for (const q of o.quotes) assert.ok(q.text.length <= 225);
    assert.equal(o.records.length, o.evidence.reports);
    assert.ok(o.records.every((x) => x.url && x.sourceId));
    assert.equal(o.timeline.length, 13);
  }
  assert.ok(r.headline.openProblems > 0);
  assert.equal(r.headline.topCategories[0].label, 'Formatting', 'top category is ranked by users (300), not by cluster count');
});

test('clusterStage: majority shipped closes; new reports after a fix reopen', () => {
  const s = (stage, daysAgo) => ({ stage, createdAt: new Date(NOW - daysAgo * DAY).toISOString() });
  assert.equal(clusterStage([s('shipped', 60), s('shipped', 50), s('new', 70)], NOW).stage, 'shipped');
  const reopened = clusterStage([s('shipped', 60), s('shipped', 50), s('new', 3)], NOW);
  assert.equal(reopened.stage, 'new');
  assert.ok(reopened.note);
  assert.equal(clusterStage([s('wont_fix', 5), s('wont_fix', 6), s('new', 7)], NOW).stage, 'wont_fix');
  assert.equal(clusterStage([s('acknowledged', 5), s('new', 6)], NOW).stage, 'acknowledged');
});

test('excerpt cuts at a sentence boundary', () => {
  const t = 'First sentence is here and it is long enough to matter for the cut. ' + 'Second sentence goes on and on '.repeat(10);
  assert.equal(excerpt(t, 120), 'First sentence is here and it is long enough to matter for the cut. …');
});

test('runGrade writes opportunities.json next to the store', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grade-test-'));
  const file = path.join(dir, 'demo.csv');
  fs.writeFileSync(file, generateSyntheticCsv({ now: NOW }));
  runIngest({ file, synthetic: true, dir, now: NOW });
  const r = runGrade({ dir, includeSynthetic: true, now: NOW });
  assert.ok(fs.existsSync(path.join(dir, 'opportunities.json')));
  assert.equal(r.includesSynthetic, true);
});
