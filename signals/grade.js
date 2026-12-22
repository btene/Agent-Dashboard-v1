// Transparent grading. Every cluster gets a list of lines:
//   { component, weight, score (0-100), weighted, method, basis }
// method is one of: measured (counted from signals), estimated (inferred
// from text with a named rule), judgment (from judgments.json, with its
// reason), unknown (no data; the weight is redistributed, never filled in).
//
// total = Σ(weight·score) / Σ(weight of known lines) × confidence
// confidence shrinks grades that rest on very few users, so 3 loud reports
// cannot quietly outrank 300 quiet ones. When they still do, outrankNotes
// says exactly which lines put them ahead.

export const WEIGHTS = {
  frequency: 0.25,
  trend: 0.10,
  severity: 0.20,
  segment: 0.15,
  risk: 0.10,
  effort: 0.10,
  fit: 0.10,
};

const DAY = 86400_000;
const SEVERITY_POINTS = { blocker: 100, heavy: 60, annoyance: 25 };
const PLAN_POINTS = [[/\b(enterprise|business|team)\b/, 100], [/\b(pro|paid|premium|plus)\b/, 70], [/\btrial\b/, 60], [/\b(free|basic)\b/, 40]];
const SEGMENT_POINTS = [[/\b(churn\w*|cancel\w*|lapsed)\b/, 100], [/\b(team admin|admin)\b/, 100], [/\bpower\b/, 90], [/\b(never activated|not activated|inactive trial)\b/, 70]];
const CHURN_SOURCE = /\b(cancel\w*|churn\w*|exit)\b/i;
const CHURN_SEGMENT = /\b(churn\w*|cancel\w*|lapsed)\b/i;
const CHURN_TEXT = /\b(cancel(?:l?ing|led)?(?: my)? (?:subscription|plan)|refund|switch(?:ing|ed)? to|uninstall\w*|going back to typing|stopp(?:ed|ing) using)\b/i;

const r1 = (x) => Math.round(x * 10) / 10;
const pct = (x) => `${Math.round(x * 100)}%`;
const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));

export function distinctUsers(members) {
  const keys = new Set();
  let anonymous = 0;
  for (const s of members) { if (s.userKey) keys.add(s.userKey); else anonymous++; }
  // A report with no user key counts as its own user: we cannot prove otherwise.
  return { users: keys.size + anonymous, withKey: keys.size, anonymous };
}

export function trendOf(members, now) {
  const last30 = members.filter((s) => Date.parse(s.createdAt) > now - 30 * DAY).length;
  const prev60 = members.filter((s) => { const t = Date.parse(s.createdAt); return t <= now - 30 * DAY && t > now - 90 * DAY; }).length;
  const last90 = last30 + prev60;
  const baseline = prev60 / 2; // per-30-day rate in the 60 days before
  const ratio = (last30 + 1) / (baseline + 1); // +1 smoothing so 0→1 isn't "infinite growth"
  return { last30, prev60, last90, baselinePer30: r1(baseline), ratio: r1(ratio) };
}

export function gradeCluster(cluster, ctx) {
  const { now, judgments, datasetHasChurnSource } = ctx;
  const m = cluster.members;
  const lines = [];
  const add = (component, score, method, basis) => {
    const weight = WEIGHTS[component];
    lines.push({ component, weight, score: score == null ? null : Math.round(score), method, basis });
  };

  // Frequency — measured. log scale: 1 user → 10, 9 → 33, 99 → 67, 999 → 100.
  const u = distinctUsers(m);
  add('frequency', clamp(33.3 * Math.log10(1 + u.users)), 'measured',
    `${u.users} distinct users (${m.length} reports, ${(cluster.duplicates || []).length} near-duplicates excluded; ${u.anonymous} reports had no user id and count as separate users). Score = 33.3 × log10(1 + users).`);

  // Trend — measured.
  const t = trendOf(m, now);
  add('trend', clamp(50 + 25 * Math.log2(t.ratio)), 'measured',
    `${t.last30} report${t.last30 === 1 ? '' : 's'} in the last 30 days vs ${t.baselinePer30}/30 days in the 60 days before (ratio ${t.ratio}). Score = 50 + 25 × log2(ratio); 50 = flat.`);

  // Severity — estimated (rule tagger).
  const sevCounts = { blocker: 0, heavy: 0, annoyance: 0 };
  m.forEach((s) => { sevCounts[s.tags.severity] = (sevCounts[s.tags.severity] || 0) + 1; });
  const sevScore = m.reduce((a, s) => a + SEVERITY_POINTS[s.tags.severity], 0) / m.length;
  add('severity', sevScore, 'estimated',
    `Tagged severity: ${sevCounts.blocker} blocker, ${sevCounts.heavy} heavy editing, ${sevCounts.annoyance} annoyance (rules-v1 tagger). Mean of blocker=100, heavy=60, annoyance=25.`);

  // Segment value — measured where plan/segment present; unknown below 30% coverage.
  const vals = m.map((s) => {
    const pts = [];
    for (const [re, p] of PLAN_POINTS) if (s.plan && re.test(s.plan)) { pts.push(p); break; }
    for (const [re, p] of SEGMENT_POINTS) if (s.segment && re.test(s.segment)) { pts.push(p); break; }
    return pts.length ? Math.max(...pts) : null;
  }).filter((v) => v != null);
  const coverage = vals.length / m.length;
  if (coverage < 0.3) {
    add('segment', null, 'unknown', `Only ${pct(coverage)} of reports carry a plan or segment; not enough to score. Weight redistributed.`);
  } else {
    const plans = countBy(m, (s) => s.plan || 'unknown');
    add('segment', vals.reduce((a, b) => a + b, 0) / vals.length, 'measured',
      `Plan/segment known for ${pct(coverage)} of reports. Plans: ${fmtCounts(plans)}. Points: team/enterprise/admin/churned 100, power user 90, pro 70, trial/never-activated 60–70, free 40.`);
  }

  // Retention risk — measured / estimated / unknown. Never a dollar figure.
  const measured = m.filter((s) => CHURN_SOURCE.test(s.source) || (s.segment && CHURN_SEGMENT.test(s.segment))).length;
  const estimated = m.filter((s) => CHURN_TEXT.test(s.text)).length;
  // A churn survey only speaks for people who cancelled, so "no survey responses in
  // this cluster" is not evidence of zero risk: that case is estimated or unknown.
  const surveyNote = datasetHasChurnSource ? ' The dataset has a churn/cancel source, but none of these reports came from it.' : ' No churn data in this dataset.';
  if (measured) {
    add('risk', clamp(300 * (measured / m.length)), 'measured',
      `${measured} of ${m.length} reports come from cancellation/churn sources or churned users. Score = 300 × share (capped at 100).${estimated ? ` Another ${estimated} mention cancelling or switching in the text (not counted as measured).` : ''} Revenue impact: unknown.`);
  } else if (estimated) {
    add('risk', clamp(300 * (estimated / m.length)), 'estimated',
      `${estimated} of ${m.length} reports say they are cancelling, switching, uninstalling or stopped using it (text rule). Score = 300 × share (capped at 100).${surveyNote} Revenue impact: unknown.`);
  } else {
    add('risk', null, 'unknown', `No cancellation language in these reports.${surveyNote} Retention/revenue risk unknown; weight redistributed.`);
  }

  // Effort and strategic fit — judgment.
  const j = { ...(judgments.categories[cluster.category] || judgments.categories.other), ...(judgments.clusters[cluster.key] || {}) };
  const overridden = Boolean(judgments.clusters[cluster.key]);
  add('effort', judgments.scales.effort[j.effort], 'judgment',
    `Effort ${j.effort} (S=100, M=60, L=30, XL=10; cheaper scores higher). ${j.effortReason}${overridden ? ' [cluster override]' : ' [category default]'}`);
  add('fit', judgments.scales.fit[j.fit], 'judgment',
    `Fit "${j.fit}" (future=100, table_stakes=70, adjacent=40). ${j.fitReason}${overridden ? ' [cluster override]' : ' [category default]'}`);

  const known = lines.filter((l) => l.score != null);
  const wSum = known.reduce((a, l) => a + l.weight, 0);
  for (const l of lines) l.weighted = l.score == null ? null : r1((l.weight / wSum) * l.score);
  const raw = known.reduce((a, l) => a + l.weighted, 0);
  // confidence: 1 user → 0.72, 3 → 0.82, 10+ → 1.0
  const confidence = Math.min(1, 0.6 + 0.4 * Math.log10(1 + u.users) / Math.log10(11));
  const total = r1(raw * confidence);

  return {
    total,
    letter: total >= 70 ? 'A' : total >= 55 ? 'B' : total >= 40 ? 'C' : 'D',
    raw: r1(raw),
    confidence: Math.round(confidence * 100) / 100,
    confidenceBasis: `× ${confidence.toFixed(2)} evidence confidence (${u.users} users; 1 → 0.72, 3 → 0.82, 10+ → 1.00)`,
    weightsUsed: r1(wSum * 100) + '% of weight had data',
    lines,
    users: u.users,
    trend: t,
    severityCounts: sevCounts,
  };
}

/** Adds an explicit note wherever a smaller cluster outranks a much larger one. */
export function explainOutranks(ranked) {
  ranked.forEach((a, i) => {
    const bigger = ranked.slice(i + 1).filter((b) => b.grade.users >= 3 * a.grade.users && b.grade.users - a.grade.users >= 5)
      .sort((x, y) => y.grade.users - x.grade.users)[0];
    if (!bigger) return;
    const byComp = Object.fromEntries(bigger.grade.lines.map((l) => [l.component, l]));
    const reasons = a.grade.lines
      .filter((l) => l.score != null && byComp[l.component]?.score != null && l.weighted - byComp[l.component].weighted >= 2)
      .sort((x, y) => (y.weighted - byComp[y.component].weighted) - (x.weighted - byComp[x.component].weighted))
      .map((l) => `${l.component} ${l.score} vs ${byComp[l.component].score}`);
    const unknownThere = bigger.grade.lines.filter((l) => l.score == null && a.grade.lines.find((x) => x.component === l.component)?.score != null).map((l) => l.component);
    a.outrankNote = `Ranks above "${bigger.label}" (${bigger.grade.users} users) with only ${a.grade.users} users because of ${reasons.join(', ') || 'small differences across several lines'}` +
      (unknownThere.length ? `; the larger cluster has no data for ${unknownThere.join(', ')}` : '') +
      '. Treat as a hypothesis to validate, not a settled priority.';
  });
}

export function countBy(arr, f) {
  const m = {};
  for (const x of arr) { const k = f(x); m[k] = (m[k] || 0) + 1; }
  return m;
}
const fmtCounts = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
