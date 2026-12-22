// Evaluation of tagging and clustering against a hand-labelled set.
//
// Re-run whenever tagger rules, facet rules, prompts or models change:
//   npm run signals:eval                    compare with signals/eval/baseline.json
//   npm run signals:eval -- --update-baseline   accept the current scores as the new baseline
//
// The bundled set (signals/eval/labeled.jsonl) is 60 SYNTHETIC reports written
// and labelled for this repo, phrased differently from the demo generator so
// it measures real gaps. It is not real user feedback, and labels written by
// the same author as the rules are not independent. Replace or extend it with
// a sample of real signals labelled by people before trusting the scores.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tag as ruleTag, TAGGER_VERSION } from './tagger.js';
import { clusterSignals, primaryCategory } from './cluster.js';
import { detectLanguage } from './language.js';
import { PAIN_CATEGORIES, KINDS, SEVERITIES } from './schema.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LABELS_FILE = path.join(HERE, 'eval', 'labeled.jsonl');
export const BASELINE_FILE = path.join(HERE, 'eval', 'baseline.json');
export const MAX_DROP = 0.03; // a metric may fall this much below baseline before the run fails

export function loadLabels(file = LABELS_FILE) {
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => {
    const x = JSON.parse(l);
    for (const p of x.pain) if (!PAIN_CATEGORIES.includes(p)) throw new Error(`line ${i + 1}: unknown pain "${p}"`);
    if (!KINDS.includes(x.kind)) throw new Error(`line ${i + 1}: unknown kind "${x.kind}"`);
    if (!SEVERITIES.includes(x.severity)) throw new Error(`line ${i + 1}: unknown severity "${x.severity}"`);
    if (!x.problem) throw new Error(`line ${i + 1}: missing problem id`);
    return x;
  });
}

const r3 = (x) => Math.round(x * 1000) / 1000;
const f1 = (p, r) => (p + r ? (2 * p * r) / (p + r) : 0);

/** Score a tagger. `tagFn(signal) -> { pain, kind, severity }` — the rule tagger by default. */
export function evaluate(labels = loadLabels(), { tagFn = ruleTag, now = Date.parse('2026-12-01T00:00:00Z') } = {}) {
  const rows = labels.map((x, i) => {
    const signal = {
      id: x.id, text: x.text, title: null, userKey: `eval_${i}`, createdAt: new Date(now - i * 3600_000).toISOString(),
      source: 'eval', stage: 'new', plan: null, segment: null, platform: null, lang: detectLanguage(x.text), duplicateOf: null,
    };
    signal.tags = tagFn(signal);
    return { gold: x, signal, pred: signal.tags };
  });

  // pain categories: multi-label, micro-averaged, plus per category
  let tp = 0; let fp = 0; let fn = 0;
  const per = Object.fromEntries(PAIN_CATEGORIES.map((c) => [c, { tp: 0, fp: 0, fn: 0 }]));
  for (const { gold, pred } of rows) {
    for (const c of pred.pain) { if (gold.pain.includes(c)) { tp++; per[c].tp++; } else { fp++; per[c].fp++; } }
    for (const c of gold.pain) if (!pred.pain.includes(c)) { fn++; per[c].fn++; }
  }
  const painP = tp / (tp + fp || 1);
  const painR = tp / (tp + fn || 1);
  const perCategory = Object.fromEntries(Object.entries(per).filter(([, v]) => v.tp + v.fn + v.fp).map(([c, v]) => {
    const p = v.tp / (v.tp + v.fp || 1); const r = v.tp / (v.tp + v.fn || 1);
    return [c, { support: v.tp + v.fn, precision: r3(p), recall: r3(r), f1: r3(f1(p, r)) }];
  }));

  const acc = (fn2) => rows.filter(fn2).length / rows.length;
  const confusion = (field, values) => Object.fromEntries(values.map((g) => [g, Object.fromEntries(values.map((p) => [p, rows.filter((r) => r.gold[field] === g && r.pred[field] === p).length]))]));

  // clustering: pairwise precision / recall over "same problem" (praise excluded: it is never open work)
  const nonPraise = rows.filter((r) => r.gold.kind !== 'praise');
  const { clusters } = clusterSignals(nonPraise.filter((r) => r.pred.kind !== 'praise').map((r) => r.signal));
  const clusterOf = new Map();
  for (const c of clusters) for (const s of c.members) clusterOf.set(s.id, c.key);
  let ptp = 0; let pfp = 0; let pfn = 0;
  for (let i = 0; i < nonPraise.length; i++) {
    for (let j = i + 1; j < nonPraise.length; j++) {
      const a = nonPraise[i]; const b = nonPraise[j];
      const goldSame = a.gold.problem === b.gold.problem;
      const ca = clusterOf.get(a.gold.id); const cb = clusterOf.get(b.gold.id);
      const predSame = ca != null && ca === cb;
      if (goldSame && predSame) ptp++; else if (predSame) pfp++; else if (goldSame) pfn++;
    }
  }
  const cp = ptp / (ptp + pfp || 1);
  const cr = ptp / (ptp + pfn || 1);

  const errors = rows.filter((r) => r.pred.kind !== r.gold.kind || r.pred.severity !== r.gold.severity || primaryCategory(r.pred.pain) !== primaryCategory(r.gold.pain))
    .map((r) => ({ id: r.gold.id, text: r.gold.text, gold: { primary: primaryCategory(r.gold.pain), kind: r.gold.kind, severity: r.gold.severity }, pred: { primary: primaryCategory(r.pred.pain), kind: r.pred.kind, severity: r.pred.severity } }));

  return {
    taggerVersion: rows[0]?.pred.taggerVersion || TAGGER_VERSION,
    items: rows.length,
    metrics: {
      pain_precision: r3(painP),
      pain_recall: r3(painR),
      pain_f1: r3(f1(painP, painR)),
      primary_category_accuracy: r3(acc((r) => primaryCategory(r.pred.pain) === primaryCategory(r.gold.pain))),
      kind_accuracy: r3(acc((r) => r.pred.kind === r.gold.kind)),
      severity_accuracy: r3(acc((r) => r.pred.severity === r.gold.severity)),
      cluster_pair_precision: r3(cp),
      cluster_pair_recall: r3(cr),
      cluster_pair_f1: r3(f1(cp, cr)),
    },
    perCategory,
    confusion: { kind: confusion('kind', KINDS), severity: confusion('severity', SEVERITIES) },
    errors,
  };
}

/** Compare with the stored baseline. Returns { ok, regressions, improvements }. */
export function compareToBaseline(result, baseline, maxDrop = MAX_DROP) {
  const regressions = []; const improvements = [];
  for (const [k, v] of Object.entries(result.metrics)) {
    const b = baseline?.metrics?.[k];
    if (b == null) continue;
    if (v < b - maxDrop) regressions.push({ metric: k, baseline: b, now: v });
    else if (v > b + maxDrop) improvements.push({ metric: k, baseline: b, now: v });
  }
  return { ok: regressions.length === 0, regressions, improvements };
}

export function loadBaseline(file = BASELINE_FILE) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

export function saveBaseline(result, file = BASELINE_FILE) {
  const { errors, ...rest } = result;
  fs.writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), ...rest }, null, 2) + '\n');
}
