#!/usr/bin/env node
// Usage:
//   npm run signals:ingest -- --file export.csv [--source intercom] [--dry-run]
//                              [--map text=Conversation body] [--synthetic]
//   npm run signals:stats
import { runIngest } from './pipeline.js';
import { loadStore } from './store.js';

function parseArgs(argv) {
  const args = { map: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--file') args.file = next();
    else if (a === '--source') args.source = next();
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--synthetic') args.synthetic = true;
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

try {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === 'stats') stats();
  else {
    if (!args.file) throw new Error('--file is required (path to a CSV export)');
    const { run } = runIngest({ file: args.file, source: args.source, columnOverrides: args.map, dryRun: args.dryRun, synthetic: args.synthetic });
    printSteps(run);
  }
} catch (err) {
  console.error(`error: ${err.message}`);
  process.exit(1);
}
