#!/usr/bin/env node
// Usage:
//   npm run signals:ingest -- --file export.csv [--source intercom] [--dry-run]
//                              [--map text=Conversation body] [--synthetic]
//   npm run signals:stats
//   npm run signals:grade -- [--top 15] [--verbose] [--include-synthetic] [--now 2026-12-18]
//   npm run signals:demo      (synthetic data in data/signals-demo/, never mixed with the real store)
//   npm run signals:report -- [--demo]   static HTML report next to opportunities.json
//   npm run signals:refresh   ingest data/signals/inbox/*.csv, grade, report (daily)
//   npm run signals:digest -- [--demo] [--notify]   weekly digest; posts to SIGNALS_DIGEST_WEBHOOK only on alert
//   npm run signals:memo -- [--demo]               Phase 5 strategy memo from graded evidence
//   npm run signals:eval -- [--update-baseline]     tagging/clustering quality vs signals/eval/baseline.json
import fs from 'node:fs';
import path from 'node:path';
import { runIngest } from './pipeline.js';
import { loadStore, signalsDir } from './store.js';
import { runGrade } from './opportunities.js';
import { generateSyntheticCsv } from './synthetic.js';
import { writeReport } from './report.js';
import { runRefresh } from './refresh.js';
import { runMemo } from './memo.js';
import { runDigest, notify } from './digest.js';
import { evaluate, loadBaseline, saveBaseline, compareToBaseline, BASELINE_FILE, MAX_DROP } from './eval.js';

function parseArgs(argv) {
  const args = { map: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--file') args.file = next();
    else if (a === '--source') args.source = next();
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--synthetic') args.synthetic = true;
    else if (a === '--include-synthetic') args.includeSynthetic = true;
    else if (a === '--verbose') args.verbose = true;
    else if (a === '--demo') args.demo = true;
    else if (a === '--notify') args.notify = true;
    else if (a === '--update-baseline') args.updateBaseline = true;
    else if (a === '--top') args.top = Number(next());
    else if (a === '--now') args.now = Date.parse(next());
    else if (a === '--map') {
      const [k, ...v] = next().split('=');
      args.map[k] = v.join('=');
    } else if (!args.command) args.command = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

function printSteps(run) {
  console.log(`\n${run.dryRun ? 'DRY RUN — nothing written' : 'Ingested'}: ${run.file}${run.synthetic ? '  [SYNTHETIC]' : ''}`);
  console.log('step                   in    out  notes');
  for (const s of run.steps) {
    const extra = [s.dropped ? `dropped ${JSON.stringify(s.dropped)}` : '', s.note || ''].filter(Boolean).join('  ');
    console.log(`${s.step.padEnd(20)} ${String(s.in).padStart(5)} ${String(s.out).padStart(6)}  ${extra}`);
  }
  for (const [reason, lines] of Object.entries(run.droppedLines)) {
    console.log(`  dropped ${reason}: lines ${lines.slice(0, 20).join(', ')}${lines.length > 20 ? ` … (+${lines.length - 20})` : ''}`);
  }
  console.log(`inserted ${run.inserted}, updated ${run.updated}`);
}

function stats() {
  const { data, file } = loadStore();
  const real = data.signals.filter((s) => !s.synthetic);
  const count = (arr, f) => arr.reduce((m, s) => { for (const k of [].concat(f(s))) m[k] = (m[k] || 0) + 1; return m; }, {});
  console.log(`store: ${file}`);
  console.log(`signals: ${data.signals.length} (${real.length} real, ${data.signals.length - real.length} synthetic)`);
  console.log(`not duplicates: ${data.signals.filter((s) => !s.duplicateOf).length}`);
  console.log('by source:', count(data.signals, (s) => s.source));
  console.log('by pain:', count(data.signals, (s) => s.tags.pain));
  console.log('by kind:', count(data.signals, (s) => s.tags.kind));
  console.log('by severity:', count(data.signals, (s) => s.tags.severity));
  console.log(`runs logged: ${data.runs.length}`);
}

function printCallList(result, { top = 15, verbose = false } = {}) {
  const h = result.headline;
  console.log(`\nGenerated ${result.generatedAt}${result.includesSynthetic ? '   *** SYNTHETIC DATA — not real user feedback ***' : ''}`);
  console.log(`Input: ${result.input.signals} signals (${result.input.excludedSynthetic} synthetic excluded, ${result.input.duplicates} duplicates, ${result.input.praise} praise) -> ${result.input.clustered} clustered`);
  console.log(`Open problems: ${h.openProblems}   moved in last 30 days: ${h.movedLast30}   by stage: ${JSON.stringify(h.byStage)}`);
  console.log(`Top categories: ${h.topCategories.map((c) => `${c.label} (${c.users} users)`).join(', ')}\n`);
  console.log('rank grade  users  30d  stage         opportunity');
  for (const o of result.opportunities.slice(0, top)) {
    const moved = o.movedRecently.length ? ' *' : '';
    console.log(`${String(o.rank).padStart(4)} ${o.grade.letter} ${String(o.grade.total).padStart(4)} ${String(o.evidence.users).padStart(6)} ${String(o.grade.trend.last30).padStart(4)}  ${o.stage.padEnd(13)} ${o.label}${moved}`);
    if (verbose) {
      for (const l of o.grade.lines) console.log(`        ${l.component.padEnd(9)} w=${l.weight.toFixed(2)} score=${l.score == null ? '  —' : String(l.score).padStart(3)} -> ${l.weighted == null ? '  —' : String(l.weighted).padStart(4)}  [${l.method}] ${l.basis}`);
      console.log(`        = ${o.grade.raw} ${o.grade.confidenceBasis} = ${o.grade.total}  (${o.grade.weightsUsed})`);
      console.log(`        why: ${o.whyLead}`);
      if (o.movedRecently.length) console.log(`        moved: ${o.movedRecently.join('; ')}`);
      if (o.outrankNote) console.log(`        note: ${o.outrankNote}`);
      if (o.stageNote) console.log(`        stage: ${o.stageNote}`);
      console.log(`        key: ${o.key}`);
    }
  }
  console.log('\n* = moved in the last 30 days. Use --verbose for the line-by-line math.');
  if (result.file) console.log(`Wrote ${result.file}`);
}

function printEval(r, cmp) {
  console.log(`Eval: ${r.items} hand-labelled items, tagger ${r.taggerVersion}`);
  console.log('metric                       now    baseline');
  for (const [k, v] of Object.entries(r.metrics)) {
    const b = cmp.baseline?.metrics?.[k];
    const flag = cmp.regressions.some((x) => x.metric === k) ? '  REGRESSED' : cmp.improvements.some((x) => x.metric === k) ? '  improved' : '';
    console.log(`${k.padEnd(28)} ${v.toFixed(3)}  ${b == null ? '  —  ' : b.toFixed(3)}${flag}`);
  }
  console.log('\nper category (support / precision / recall):');
  for (const [c, m] of Object.entries(r.perCategory)) console.log(`  ${c.padEnd(18)} ${String(m.support).padStart(3)}  P ${m.precision.toFixed(2)}  R ${m.recall.toFixed(2)}`);
  console.log(`\n${r.errors.length} items with a wrong main category, kind or severity. First 10:`);
  for (const e of r.errors.slice(0, 10)) console.log(`  ${e.id} gold ${e.gold.primary}/${e.gold.kind}/${e.gold.severity}  got ${e.pred.primary}/${e.pred.kind}/${e.pred.severity}  "${e.text.slice(0, 70)}"`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === 'refresh') {
    const r = runRefresh({ includeSynthetic: args.includeSynthetic, log: (m) => console.log(m) });
    console.log(`refresh done: ${r.ingested.length} file(s), ${r.openProblems} open problems`);
    if (r.ingested.some((f) => f.error)) process.exitCode = 1;
    return;
  }
  if (args.command === 'digest') {
    const dir = args.demo ? path.resolve(process.env.DATA_DIR || 'data', 'signals-demo') : signalsDir();
    const out = runDigest({ dir });
    console.log(out.markdown);
    console.log(`Wrote ${out.file}`);
    if (args.notify) console.log('notify:', JSON.stringify(await notify(out)));
    return;
  }
  if (args.command === 'memo') {
    const dir = args.demo ? path.resolve(process.env.DATA_DIR || 'data', 'signals-demo') : signalsDir();
    const out = runMemo({ dir, evalBaselineFile: BASELINE_FILE });
    console.log(out.markdown);
    console.log(`Wrote ${out.file}`);
    return;
  }
  if (args.command === 'eval') {
    const r = evaluate();
    const baseline = loadBaseline();
    const cmp = { baseline, ...compareToBaseline(r, baseline) };
    printEval(r, cmp);
    if (args.updateBaseline) { saveBaseline(r); console.log(`\nBaseline updated: ${BASELINE_FILE}`); return; }
    if (!baseline) console.log('\nNo baseline yet. Run with --update-baseline to record one.');
    else if (!cmp.ok) { console.log(`\nFAIL: ${cmp.regressions.length} metric(s) dropped more than ${MAX_DROP} below baseline.`); process.exitCode = 1; }
    else console.log('\nOK: no metric dropped more than ' + MAX_DROP + ' below baseline.');
    return;
  }
  legacy(args);
}

function legacy(args) {
  if (args.command === 'stats') stats();
  else if (args.command === 'grade') {
    printCallList(runGrade({ includeSynthetic: args.includeSynthetic, now: args.now || Date.now() }), args);
  } else if (args.command === 'demo') {
    const dir = path.resolve(process.env.DATA_DIR || 'data', 'signals-demo');
    const now = args.now || Date.parse('2026-12-18T00:00:00Z');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'synthetic-demo.csv');
    fs.writeFileSync(file, generateSyntheticCsv({ now }));
    const { run } = runIngest({ file, source: 'support', synthetic: true, dir, now });
    printSteps(run);
    const result = runGrade({ dir, includeSynthetic: true, now });
    printCallList(result, args);
    console.log(`Report: ${writeReport(result, path.join(dir, 'report.html'))}`);
  } else if (args.command === 'report') {
    const dir = args.demo ? path.resolve(process.env.DATA_DIR || 'data', 'signals-demo') : signalsDir();
    const src = path.join(dir, 'opportunities.json');
    if (!fs.existsSync(src)) throw new Error(`${src} not found. Run signals:grade (or signals:demo) first.`);
    console.log(`Report: ${writeReport(JSON.parse(fs.readFileSync(src, 'utf8')), path.join(dir, 'report.html'))}`);
  }
  else {
    if (!args.file) throw new Error('--file is required (path to a CSV export)');
    const { run } = runIngest({ file: args.file, source: args.source, columnOverrides: args.map, dryRun: args.dryRun, synthetic: args.synthetic });
    printSteps(run);
  }
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exit(1);
});
