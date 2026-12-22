// Weekly digest: what changed since the snapshot about a week ago.
//
// It alerts only on meaningful change, each with a named rule:
//   new_problem      a problem first seen since last week with ≥ MIN_USERS users
//   spike            last week's reports ≥ SPIKE_MIN and ≥ SPIKE_RATIO × the 4 weeks before
//                    (adds a release hint when one app version has ≥ 60% of the last 14 days)
//   grade_crossed    grade crossed 55 (B) or 70 (A), up or down
//   reopened         a problem marked shipped is getting new open reports
//   shipped          a problem moved to shipped: confirm and close it
// Everything else (small movements) is listed as context but never alerts.
import fs from 'node:fs';
import path from 'node:path';

export const RULES = { MIN_USERS: 5, SPIKE_MIN: 5, SPIKE_RATIO: 2.5, THRESHOLDS: [55, 70], VERSION_SHARE: 0.6, VERSION_LIFT: 0.25 };
const DAY = 86400_000;

export function loadSnapshots(dir) {
  const hist = path.join(dir, 'history');
  if (!fs.existsSync(hist)) return [];
  return fs.readdirSync(hist).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
    .map((f) => ({ date: f.slice(0, 10), file: path.join(hist, f) }));
}

/** The snapshot to compare with: the newest one at least 6 days older than `current`. */
export function pickPrevious(snapshots, currentDate) {
  const cutoff = new Date(Date.parse(currentDate) - 6 * DAY).toISOString().slice(0, 10);
  const older = snapshots.filter((s) => s.date <= cutoff);
  return older.at(-1) || null;
}

function spikeOf(o, versionMix) {
  const t = o.timeline;
  if (!t || t.length < 5) return null;
  const last = t.at(-1).reports;
  const prior = t.slice(-5, -1).map((w) => w.reports);
  const mean = prior.reduce((a, b) => a + b, 0) / prior.length;
  if (last < RULES.SPIKE_MIN || last < RULES.SPIKE_RATIO * Math.max(1, mean)) return null;
  // Name a release only if it is over-represented in this problem compared with
  // every problem's reports from the same 14 days. A new version that everyone is
  // on dominates every cluster, so it is not blamed by itself.
  const versions = Object.entries(o.appVersionsLast14 || {}).sort((a, b) => b[1] - a[1]);
  const vTotal = versions.reduce((a, [, n]) => a + n, 0);
  const top = versions[0];
  let release = null;
  if (top && vTotal >= RULES.SPIKE_MIN) {
    const share = top[1] / vTotal;
    const overall = versionMix.total ? (versionMix.counts[top[0]] || 0) / versionMix.total : 1;
    if (share >= RULES.VERSION_SHARE && share - overall >= RULES.VERSION_LIFT) release = { version: top[0], share, overall };
  }
  return { last, priorMean: Math.round(mean * 10) / 10, release };
}

function versionMixOf(opps) {
  const counts = {};
  for (const o of opps) for (const [v, n] of Object.entries(o.appVersionsLast14 || {})) counts[v] = (counts[v] || 0) + n;
  return { counts, total: Object.values(counts).reduce((a, n) => a + n, 0) };
}

export function buildDigest(current, previous) {
  const prevById = new Map((previous?.opportunities || []).map((o) => [o.id, o]));
  const items = { new_problem: [], spike: [], grade_crossed: [], reopened: [], shipped: [] };
  const context = [];
  const versionMix = versionMixOf(current.opportunities);

  for (const o of current.opportunities) {
    const p = prevById.get(o.id);
    const ref = { id: o.id, label: o.label, grade: `${o.grade.letter} ${o.grade.total}`, users: o.evidence.users, stage: o.stage };
    if (!p) {
      if (previous && o.open && o.evidence.users >= RULES.MIN_USERS) items.new_problem.push({ ...ref, why: `${o.evidence.users} users since ${o.firstSeen.slice(0, 10)}` });
      continue;
    }
    const sp = o.open && spikeOf(o, versionMix);
    if (sp) items.spike.push({ ...ref, why: `${sp.last} reports last week vs ${sp.priorMean}/week in the 4 weeks before${sp.release ? `; ${Math.round(sp.release.share * 100)}% of its last 14 days are on app version ${sp.release.version} vs ${Math.round(sp.release.overall * 100)}% across all problems, so check that release` : ''}` });
    for (const t of RULES.THRESHOLDS) {
      if ((p.total < t) !== (o.grade.total < t)) {
        items.grade_crossed.push({ ...ref, why: `grade ${p.total} → ${o.grade.total} (${o.grade.total >= t ? 'rose above' : 'fell below'} ${t})` });
        break;
      }
    }
    if (o.stageNote && !p.reopened) items.reopened.push({ ...ref, why: o.stageNote });
    if (o.stage === 'shipped' && p.stage !== 'shipped') items.shipped.push({ ...ref, why: `was ${p.stage}; confirm the fix and close the related records` });
    const du = o.evidence.users - p.users;
    if (du >= 5 && du / Math.max(1, p.users) >= 0.2) context.push({ ...ref, why: `+${du} users (${p.users} → ${o.evidence.users})` });
  }
  const gone = (previous?.opportunities || []).filter((p) => !current.opportunities.some((o) => o.id === p.id));

  const alert = Object.values(items).some((l) => l.length > 0);
  return {
    generatedAt: current.generatedAt,
    comparedWith: previous?.generatedAt || null,
    includesSynthetic: current.includesSynthetic,
    alert,
    counts: Object.fromEntries(Object.entries(items).map(([k, v]) => [k, v.length])),
    items,
    context,
    gone: gone.map((p) => ({ id: p.id, label: p.label })),
    headline: current.headline,
  };
}

const TITLES = {
  new_problem: 'New problems',
  spike: 'Spikes',
  grade_crossed: 'Crossed a grade threshold',
  reopened: 'Reopened after a fix',
  shipped: 'Shipped: confirm and close',
};

export function renderDigestMarkdown(d) {
  const lines = [];
  lines.push(`# Weekly user-problem digest: ${d.generatedAt.slice(0, 10)}`);
  if (d.includesSynthetic) lines.push('', '> **SYNTHETIC DEMO DATA. Not real user feedback.**');
  lines.push('', d.comparedWith ? `Compared with ${d.comparedWith.slice(0, 10)}.` : 'First digest: there is no snapshot from a week ago, so this only sets the baseline.');
  lines.push(`Open problems: ${d.headline.openProblems} · moved in the last 30 days: ${d.headline.movedLast30} · top categories: ${d.headline.topCategories.slice(0, 3).map((c) => `${c.label} (${c.users})`).join(', ')}`);
  if (!d.alert) {
    lines.push('', '**No meaningful change this week.** No new problems over the size threshold, no spikes, no grade crossings, nothing reopened or shipped.');
  }
  for (const [k, title] of Object.entries(TITLES)) {
    if (!d.items[k].length) continue;
    lines.push('', `## ${title} (${d.items[k].length})`);
    for (const i of d.items[k]) lines.push(`- **${i.label}** (${i.grade}, ${i.users} users, ${i.stage}): ${i.why}`);
  }
  if (d.context.length) {
    lines.push('', '## Growing (context, no alert)');
    for (const i of d.context) lines.push(`- ${i.label}: ${i.why}`);
  }
  if (d.gone.length) lines.push('', `## No longer present (${d.gone.length})`, ...d.gone.map((g) => `- ${g.label}`));
  lines.push('', `_Alert rules: new problem ≥ ${RULES.MIN_USERS} users; spike ≥ ${RULES.SPIKE_MIN} reports and ≥ ${RULES.SPIKE_RATIO}× the prior 4-week average; grade crossing ${RULES.THRESHOLDS.join(' or ')}; reopened; shipped._`);
  return lines.join('\n') + '\n';
}

export function runDigest({ dir }) {
  const src = path.join(dir, 'opportunities.json');
  if (!fs.existsSync(src)) throw new Error(`${src} not found. Run signals:grade first.`);
  const current = JSON.parse(fs.readFileSync(src, 'utf8'));
  const prevRef = pickPrevious(loadSnapshots(dir), current.generatedAt);
  const previous = prevRef ? JSON.parse(fs.readFileSync(prevRef.file, 'utf8')) : null;
  const digest = buildDigest(current, previous);
  const md = renderDigestMarkdown(digest);
  const outDir = path.join(dir, 'digests');
  fs.mkdirSync(outDir, { recursive: true });
  const base = path.join(outDir, current.generatedAt.slice(0, 10));
  fs.writeFileSync(`${base}.md`, md);
  fs.writeFileSync(`${base}.json`, JSON.stringify(digest, null, 1));
  return { digest, markdown: md, file: `${base}.md` };
}

/**
 * Posts the digest to a webhook (Slack-compatible {text}) only when it alerts.
 * The URL comes from SIGNALS_DIGEST_WEBHOOK; nothing is sent without it.
 */
export async function notify({ digest, markdown }, { url = process.env.SIGNALS_DIGEST_WEBHOOK, fetchFn = fetch } = {}) {
  if (!url) return { sent: false, reason: 'SIGNALS_DIGEST_WEBHOOK not set' };
  if (!digest.alert) return { sent: false, reason: 'no meaningful change' };
  const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: markdown }) });
  return { sent: res.ok, status: res.status };
}
