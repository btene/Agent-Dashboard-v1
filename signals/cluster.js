// Group signals into distinct user problems ("opportunities").
//
// v1 is deliberately explainable: a cluster key is
//     primary pain category × (broken | request) × facet
// where the facet is a specific sub-problem found by named rules (which app,
// which language, "regression after an update", …). Signals tagged only
// 'other' are grouped by TF-IDF similarity so new themes still surface.
// Every membership decision can be traced to a rule id.
import crypto from 'node:crypto';

// When a signal hits several pain categories, the most specific one becomes
// its primary cluster; the others become "related" links.
export const PRIMARY_PRIORITY = [
  'editing_commands', 'meetings', 'long_form', 'multilingual', 'privacy', 'platform_gaps',
  'personalization', 'app_compatibility', 'onboarding', 'pricing', 'formatting',
  'latency', 'accuracy', 'accessibility', 'other',
];

export const CATEGORY_LABELS = {
  accuracy: 'Transcription accuracy', latency: 'Latency', formatting: 'Formatting',
  personalization: 'Personal dictionary & style', app_compatibility: 'App compatibility',
  privacy: 'Privacy & compliance', pricing: 'Pricing', onboarding: 'Onboarding & setup',
  platform_gaps: 'Missing platform', editing_commands: 'Voice editing & commands',
  long_form: 'Long-form dictation', meetings: 'Meetings', accessibility: 'Accessibility',
  multilingual: 'Multilingual', other: 'Other',
};

const APPS = ['slack', 'gmail', 'outlook', 'notion', 'vs code', 'cursor', 'terminal', 'google docs', 'word', 'excel', 'teams', 'chrome', 'safari', 'figma', 'linear', 'jira', 'obsidian', 'discord', 'whatsapp', 'imessage'];
const appRe = new RegExp(`\\b(${APPS.map((a) => a.replace(' ', ' ?')).join('|')})\\b`, 'i');

// [ruleId, facet value or function(text, signal) -> facet|null]
const FACETS = {
  app_compatibility: [['facet.app', (t) => { const m = t.match(appRe); return m ? m[1].toLowerCase().replace(/^vscode$/, 'vs code') : null; }]],
  platform_gaps: [['facet.platform', (t) => (t.match(/\b(linux|android|ipad|chromebook|web (?:app|version)|browser extension|windows arm|apple watch|vision pro)\b/i) || [])[1]?.toLowerCase() || null]],
  multilingual: [
    ['facet.codeswitch', (t) => (/\b(switch(?:ing)? between|code[- ]switch\w*|cambio entre|mix(?:ing)? (?:languages|english))\b/i.test(t) ? 'switching languages mid-dictation' : null)],
    ['facet.language', (t, s) => (t.match(/\b(spanish|español|french|german|portuguese|hindi|mandarin|chinese|japanese|korean|arabic|hebrew|russian|italian|dutch|polish|turkish)\b/i) || [])[1]?.toLowerCase().replace('español', 'spanish') || (s.lang && !['en', 'und'].includes(s.lang) ? `lang:${s.lang}` : null)],
  ],
  latency: [['facet.regression', (t) => (/\b(since (?:the )?(?:last |latest |recent )?update|after (?:the )?(?:last |latest )?update|used to be (?:fast|instant)|regress\w*|new version)\b/i.test(t) ? 'regression after update' : null)]],
  accuracy: [
    ['facet.accent', (t) => (/\b(accent|non[- ]native|mumbl\w*|soft[- ]spoken|stutter\w*)\b/i.test(t) ? 'accents & speech patterns' : null)],
    ['facet.noise', (t) => (/\b(noisy|background noise|cafe|office noise|open office)\b/i.test(t) ? 'background noise' : null)],
  ],
  personalization: [
    ['facet.style', (t) => (/\b(style|tone|sounds? like me|my voice|formal|casual)\b/i.test(t) ? 'writing style & tone' : null)],
    ['facet.dictionary', (t) => (/\b(dictionary|names|acronyms?|jargon|technical terms?|proper nouns?|vocabulary)\b/i.test(t) ? 'names, jargon & dictionary' : null)],
  ],
  formatting: [
    ['facet.lists', (t) => (/\b(bullet|numbered list|lists?|markdown)\b/i.test(t) ? 'lists & structure' : null)],
    ['facet.punct', (t) => (/\b(punctuat\w*|capitali[sz]\w*|commas?|periods?)\b/i.test(t) ? 'punctuation & capitalization' : null)],
  ],
  editing_commands: [
    ['facet.rewrite', (t) => (/\b(rewrite|rephrase|make (?:it|this) (?:shorter|longer|more formal|friendlier)|tone)\b/i.test(t) ? 'rewrite / transform by voice' : null)],
    ['facet.edit', (t) => (/\b(delete|undo|select|replace|scratch|edit)\b/i.test(t) ? 'edit what I just said' : null)],
    ['facet.control', (t) => (/\b(control my (?:computer|mac)|navigate|open (?:the )?app|click)\b/i.test(t) ? 'control the computer' : null)],
  ],
  privacy: [
    ['facet.ondevice', (t) => (/\b(on[- ]device|offline|local(?:ly)?)\b/i.test(t) ? 'on-device / offline mode' : null)],
    ['facet.compliance', (t) => (/\b(hipaa|gdpr|soc ?2|compliance|security review|it (?:team|department))\b/i.test(t) ? 'compliance & IT approval' : null)],
  ],
  meetings: [['facet.notes', (t) => (/\b(notes?|notetaker|summary|action items|speaker)\b/i.test(t) ? 'meeting notes & speakers' : null)]],
  long_form: [['facet.cutoff', (t) => (/\b(cuts? off|time ?limit|stops? after|max(?:imum)? length)\b/i.test(t) ? 'recording cuts off' : null)]],
};

export function primaryCategory(pain) {
  return PRIMARY_PRIORITY.find((c) => pain.includes(c)) || 'other';
}

function facetFor(category, s) {
  const text = `${s.title || ''} ${s.text}`;
  for (const [ruleId, fn] of FACETS[category] || []) {
    const v = fn(text, s);
    if (v) return { facet: v, ruleId };
  }
  return { facet: null, ruleId: null };
}

// ---- TF-IDF leader clustering, used only for the 'other' bucket ----
const STOP = new Set('the and for that this with have but not are was you your just when what from they them can its it\'s does doesnt dont don\'t can\'t cant would could should will been very really also into than then there their about like more some any all get got use using used wispr flow app dictation'.split(' '));
const stem = (w) => (w.length > 5 ? w.replace(/(ing|ed)$/, '') : w).replace(/(?<=\w{3})s$/, '');
const tokens = (t) => (String(t).toLowerCase().replace(/\[[a-z]+\]/g, ' ').match(/\p{L}{3,}/gu) || []).filter((w) => !STOP.has(w)).map(stem);

function tfidfVectors(docs) {
  const df = new Map();
  const tfs = docs.map((d) => { const tf = new Map(); for (const w of tokens(d)) tf.set(w, (tf.get(w) || 0) + 1); for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1); return tf; });
  return tfs.map((tf) => {
    const v = new Map();
    let norm = 0;
    for (const [w, c] of tf) { const x = c * Math.log((1 + docs.length) / (1 + df.get(w))); v.set(w, x); norm += x * x; }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    return v;
  });
}
const cosine = (a, b) => { let s = 0; const [x, y] = a.size < b.size ? [a, b] : [b, a]; for (const [w, v] of x) { const u = y.get(w); if (u) s += u * v; } return s; };

export const OTHER_SIMILARITY = 0.3;

function clusterOther(signals) {
  const vecs = tfidfVectors(signals.map((s) => `${s.title || ''} ${s.text}`));
  const groups = []; // { seed, centroid: Map, members: [] }
  signals.forEach((s, i) => {
    let best = null;
    for (const g of groups) { const c = cosine(vecs[i], g.centroid); if (c >= OTHER_SIMILARITY && (!best || c > best.c)) best = { g, c }; }
    if (best) {
      best.g.members.push(s);
      for (const [w, v] of vecs[i]) best.g.centroid.set(w, (best.g.centroid.get(w) || 0) + v);
      let n = 0; for (const v of best.g.centroid.values()) n += v * v; n = Math.sqrt(n);
      for (const [w, v] of best.g.centroid) best.g.centroid.set(w, v / n);
    } else groups.push({ seed: s, centroid: new Map(vecs[i]), members: [s] });
  });
  return groups.map((g) => {
    const top = [...g.centroid.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w);
    return { facet: `theme: ${top.join(', ')}`, seedId: g.seed.id, members: g.members };
  });
}

const clusterId = (key) => 'c_' + crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);

/**
 * signals -> clusters. Duplicates (duplicateOf) are attached to their
 * cluster for traceability but excluded from counts by the grader.
 * Praise is excluded from open-work clusters and reported separately.
 */
export function clusterSignals(signals) {
  const sorted = [...signals].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const praise = [];
  const byKey = new Map();
  const other = [];
  const membership = new Map(); // signal id -> cluster key

  const put = (key, base, s) => {
    if (!byKey.has(key)) byKey.set(key, { ...base, key, id: clusterId(key), members: [] });
    byKey.get(key).members.push(s);
    membership.set(s.id, key);
  };

  for (const s of sorted) {
    if (s.duplicateOf) continue;
    if (s.tags.kind === 'praise') { praise.push(s); continue; }
    const category = primaryCategory(s.tags.pain);
    if (category === 'other') { other.push(s); continue; }
    // bug-vs-request is kept as a breakdown, not a split: "it misspells names" and
    // "please add a dictionary" are the same unmet need.
    const { facet, ruleId } = facetFor(category, s);
    const key = `${category}|${facet || '*'}`;
    put(key, { category, facet, facetRule: ruleId, method: 'taxonomy' }, s);
  }

  for (const g of clusterOther(other)) {
    const key = `other|${g.seedId}`;
    for (const s of g.members) put(key, { category: 'other', facet: g.facet, facetRule: 'tfidf', method: `tfidf (cosine ≥ ${OTHER_SIMILARITY})` }, s);
  }

  // duplicates follow their original
  for (const s of sorted) {
    if (!s.duplicateOf) continue;
    const key = membership.get(s.duplicateOf);
    if (key) byKey.get(key).duplicates = [...(byKey.get(key).duplicates || []), s];
  }

  for (const c of byKey.values()) c.label = labelFor(c);
  return { clusters: [...byKey.values()], praise };
}

function labelFor(c) {
  const base = CATEGORY_LABELS[c.category] || c.category;
  if (c.category === 'other') return `Other — ${c.facet}`;
  if (c.category === 'app_compatibility' && c.facet) return `Doesn't work well in ${c.facet === 'vs code' ? 'VS Code' : c.facet[0].toUpperCase() + c.facet.slice(1)}`;
  if (c.category === 'platform_gaps' && c.facet) return `No ${c.facet} app`;
  return c.facet ? `${base}: ${c.facet}` : `${base} (general)`;
}
