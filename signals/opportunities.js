// Phase 2 orchestrator: stored signals -> graded, ranked opportunities.
// Output (data/signals/opportunities.json) is what the dashboard and the
// weekly digest read. It contains anonymized excerpts only — no user keys.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clusterSignals, CATEGORY_LABELS } from './cluster.js';
import { gradeCluster, explainOutranks, countBy, WEIGHTS } from './grade.js';
import { loadStore, signalsDir } from './store.js';

const DAY = 86400_000;
const STAGE_ORDER = ['new', 'acknowledged', 'in_progress', 'shipped', 'wont_fix'];
const OPEN_STAGES = new Set(['new', 'acknowledged', 'in_progress']);
const SEV_RANK = { blocker: 0, heavy: 1, annoyance: 2 };

export function loadJudgments(file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'judgments.json')) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Cluster stage from member stages. "Shipped" needs a majority of recent
 * reports to be shipped, so one closed ticket doesn't close a live problem.
 */
export function clusterStage(members, now) {
  const counts = countBy(members, (s) => s.stage || 'new');
  const n = members.length;
  const recent = members.filter((s) => Date.parse(s.createdAt) > now - 30 * DAY);
  const openAfterShip = recent.some((s) => OPEN_STAGES.has(s.stage || 'new')) && counts.shipped;
  let stage;
  if ((counts.shipped || 0) / n >= 0.5 && !openAfterShip) stage = 'shipped';
  else if ((counts.wont_fix || 0) / n >= 0.5) stage = 'wont_fix';
  else if (counts.in_progress) stage = 'in_progress';
  else if (counts.acknowledged) stage = 'acknowledged';
  else stage = 'new';
  const note = openAfterShip ? `${recent.filter((s) => OPEN_STAGES.has(s.stage || 'new')).length} new open reports in the last 30 days although some reports are marked shipped — possible regression or incomplete fix.` : null;
  return { stage, stageCounts: counts, note };
}

export function excerpt(text, max = 220) {
  const t = String(text).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (end > max * 0.4 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '')) + ' …';
}

function pickQuotes(members, k = 3) {
  // Most severe first, then most recent; one per platform where possible for variety.
  const sorted = [...members].sort((a, b) => SEV_RANK[a.tags.severity] - SEV_RANK[b.tags.severity] || b.createdAt.localeCompare(a.createdAt));
  const out = [];
  const seenPlatforms = new Set();
  for (const s of sorted) {
    if (out.length >= k) break;
    if (seenPlatforms.has(s.platform) && sorted.length > k * 2) continue;
    seenPlatforms.add(s.platform);
    out.push({ signalId: s.id, text: excerpt(s.text), source: s.source, date: s.createdAt.slice(0, 10), platform: s.platform, severity: s.tags.severity, lang: s.lang });
  }
  for (const s of sorted) { if (out.length >= k) break; if (!out.find((q) => q.signalId === s.id)) out.push({ signalId: s.id, text: excerpt(s.text), source: s.source, date: s.createdAt.slice(0, 10), platform: s.platform, severity: s.tags.severity, lang: s.lang }); }
  return out;
}

function weeklyTimeline(members, now, weeks = 13) {
  const start = now - weeks * 7 * DAY;
  const buckets = Array.from({ length: weeks }, (_, i) => ({ weekStart: new Date(start + i * 7 * DAY).toISOString().slice(0, 10), reports: 0 }));
  for (const s of members) {
    const i = Math.floor((Date.parse(s.createdAt) - start) / (7 * DAY));
    if (i >= 0 && i < weeks) buckets[i].reports++;
  }
  return buckets;
}

function movedRecently(c, stageInfo, now) {
  const reasons = [];
  const first = Math.min(...c.members.map((s) => Date.parse(s.createdAt)));
  if (first > now - 30 * DAY) reasons.push('new problem: first reported in the last 30 days');
  if (c.grade.trend.last30 && c.grade.trend.ratio >= 2) reasons.push(`reports up ${c.grade.trend.ratio}× vs the prior baseline`);
  const stageMoves = c.members.filter((s) => s.stageChangedAt && Date.parse(s.stageChangedAt) > now - 30 * DAY).length;
  if (stageMoves) reasons.push(`${stageMoves} report(s) changed status in the last 30 days`);
  if (stageInfo.note) reasons.push('reopened after a fix');
  return reasons;
}

function whyLead(c) {
  const g = c.grade;
  const sev = g.severityCounts;
  const parts = [`${g.users} user${g.users === 1 ? '' : 's'} reported this`];
  if (sev.blocker) parts.push(`${sev.blocker} say it stops them from dictating`);
  else if (sev.heavy) parts.push(`${sev.heavy} say it forces heavy editing`);
  if (g.trend.last30) parts.push(`${g.trend.last30} new in the last 30 days${g.trend.ratio >= 1.5 ? ` (${g.trend.ratio}× baseline)` : g.trend.ratio <= 0.67 ? ' (cooling)' : ''}`);
  const stageText = { new: 'no response recorded yet', acknowledged: 'acknowledged but not started', in_progress: 'in progress, not shipped', shipped: 'marked shipped', wont_fix: "marked won't fix" }[c.stage];
  parts.push(stageText);
  const risk = g.lines.find((l) => l.component === 'risk');
  if (risk.score) parts.push(`retention risk ${risk.method}`);
  return parts.join('; ') + '.';
}

export function buildOpportunities(signals, { now = Date.now(), judgments = loadJudgments(), includeSynthetic = false } = {}) {
  const pool = signals.filter((s) => includeSynthetic || !s.synthetic);
  const excludedSynthetic = signals.length - pool.length;
  const { clusters, praise } = clusterSignals(pool);
  const datasetHasChurnSource = pool.some((s) => /\b(cancel\w*|churn\w*|exit)\b/i.test(s.source));
  const ctx = { now, judgments, datasetHasChurnSource };

  for (const c of clusters) {
    c.grade = gradeCluster(c, ctx);
    const st = clusterStage(c.members, now);
    c.stage = st.stage;
    c.stageCounts = st.stageCounts;
    c.stageNote = st.note;
    c.open = OPEN_STAGES.has(c.stage);
    c.movedRecently = movedRecently(c, st, now);
  }

  // rank: open work first, then by grade; ties broken by users then recency
  const ranked = clusters.sort((a, b) => (b.open - a.open) || (b.grade.total - a.grade.total) || (b.grade.users - a.grade.users) || a.id.localeCompare(b.id));
  explainOutranks(ranked.filter((c) => c.open));

  // related clusters: other categories that members of this cluster also mention
  const byCategory = {};
  for (const c of ranked) (byCategory[c.category] ||= []).push(c);
  const out = ranked.map((c, i) => {
    const secondary = countBy(c.members.flatMap((s) => s.tags.pain.filter((p) => p !== c.category && p !== 'other')), (p) => p);
    const related = Object.entries(secondary).sort((a, b) => b[1] - a[1]).slice(0, 3).flatMap(([cat, n]) =>
      (byCategory[cat] || []).slice(0, 1).map((r) => ({ id: r.id, label: r.label, sharedReports: n })));
    const sameCategory = (byCategory[c.category] || []).filter((r) => r.id !== c.id).slice(0, 2).map((r) => ({ id: r.id, label: r.label, sharedReports: 0 }));
    return {
      rank: i + 1,
      id: c.id,
      key: c.key,
      label: c.label,
      category: c.category,
      categoryLabel: CATEGORY_LABELS[c.category],
      facet: c.facet,
      clusterMethod: c.method,
      facetRule: c.facetRule,
      stage: c.stage,
      stageCounts: c.stageCounts,
      stageNote: c.stageNote,
      open: c.open,
      movedRecently: c.movedRecently,
      grade: c.grade,
      outrankNote: c.outrankNote || null,
      whyLead: whyLead(c),
      evidence: { reports: c.members.length, users: c.grade.users, duplicates: (c.duplicates || []).length },
      platforms: countBy(c.members, (s) => s.platform || 'unknown'),
      plans: countBy(c.members, (s) => s.plan || 'unknown'),
      segments: countBy(c.members, (s) => s.segment || 'unknown'),
      sources: countBy(c.members, (s) => s.source),
      languages: countBy(c.members, (s) => s.lang),
      appVersions: countBy(c.members.filter((s) => s.appVersion), (s) => s.appVersion),
      appVersionsLast14: countBy(c.members.filter((s) => s.appVersion && Date.parse(s.createdAt) > now - 14 * DAY), (s) => s.appVersion),
      kinds: countBy(c.members, (s) => s.tags.kind),
      jtbd: countBy(c.members, (s) => s.tags.jtbd),
      consentedForResearch: c.members.filter((s) => s.researchConsent).length,
      quotes: pickQuotes(c.members),
      timeline: weeklyTimeline(c.members, now),
      firstSeen: c.members.map((s) => s.createdAt).sort()[0],
      lastSeen: c.members.map((s) => s.createdAt).sort().at(-1),
      related: [...related, ...sameCategory].filter((r, j, arr) => arr.findIndex((x) => x.id === r.id) === j).slice(0, 4),
      records: c.members.map((s) => ({ id: s.id, source: s.source, sourceId: s.sourceId, url: s.url, date: s.createdAt.slice(0, 10), stage: s.stage, severity: s.tags.severity })),
      synthetic: c.members.some((s) => s.synthetic),
    };
  });

  const open = out.filter((o) => o.open);
  return {
    generatedAt: new Date(now).toISOString(),
    includesSynthetic: out.some((o) => o.synthetic),
    input: { signals: signals.length, excludedSynthetic, clustered: pool.filter((s) => !s.duplicateOf).length - praise.length, duplicates: pool.filter((s) => s.duplicateOf).length, praise: praise.length },
    headline: {
      openProblems: open.length,
      movedLast30: open.filter((o) => o.movedRecently.length).length,
      // ranked by users behind the category, not by how many clusters it splits into
      topCategories: [...new Set(open.map((o) => o.categoryLabel))]
        .map((label) => ({ label, users: open.filter((o) => o.categoryLabel === label).reduce((a, o) => a + o.evidence.users, 0) }))
        .sort((a, b) => b.users - a.users || a.label.localeCompare(b.label)).slice(0, 5),
      byStage: countBy(out, (o) => o.stage),
    },
    weights: WEIGHTS,
    opportunities: out,
  };
}

export function runGrade({ dir = signalsDir(), now = Date.now(), includeSynthetic = false, write = true } = {}) {
  const { data } = loadStore(dir);
  const result = buildOpportunities(data.signals, { now, includeSynthetic });
  if (write) {
    const file = path.join(dir, 'opportunities.json');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(result, null, 1));
    fs.renameSync(file + '.tmp', file);
    result.file = file;
    result.snapshotFile = writeSnapshot(result, dir);
  }
  return result;
}

/**
 * A small per-day summary of every opportunity, kept so the weekly digest can
 * say what changed. One file per day (a later run the same day replaces it).
 */
export function snapshotOf(result) {
  return {
    generatedAt: result.generatedAt,
    includesSynthetic: result.includesSynthetic,
    opportunities: result.opportunities.map((o) => ({
      id: o.id, key: o.key, label: o.label, total: o.grade.total, letter: o.grade.letter,
      users: o.evidence.users, reports: o.evidence.reports, last30: o.grade.trend.last30,
      stage: o.stage, open: o.open, reopened: Boolean(o.stageNote),
    })),
  };
}

export function writeSnapshot(result, dir) {
  const hist = path.join(dir, 'history');
  fs.mkdirSync(hist, { recursive: true });
  const file = path.join(hist, `${result.generatedAt.slice(0, 10)}.json`);
  fs.writeFileSync(file, JSON.stringify(snapshotOf(result)));
  return file;
}

export { STAGE_ORDER };
