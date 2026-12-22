// Daily refresh: ingest any CSV exports dropped in the inbox, then re-grade
// (trends move even with no new data) and rewrite the static report.
//
//   data/signals/inbox/intercom--2026-12-21.csv   -> source "intercom"
//   data/signals/inbox/export.csv                 -> source "csv"
//
// Processed files move to inbox/processed/ with a timestamp. Safe to re-run:
// ingestion is idempotent, so a file dropped twice changes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { runIngest } from './pipeline.js';
import { runGrade } from './opportunities.js';
import { writeReport } from './report.js';
import { signalsDir } from './store.js';

export function sourceFromFilename(name) {
  const m = path.basename(name).match(/^([a-z0-9_]+)--/i);
  return m ? m[1].toLowerCase() : 'csv';
}

export function runRefresh({ dir = signalsDir(), now = Date.now(), includeSynthetic = false, log = () => {} } = {}) {
  const inbox = path.join(dir, 'inbox');
  const done = path.join(inbox, 'processed');
  fs.mkdirSync(done, { recursive: true });
  const files = fs.readdirSync(inbox).filter((f) => /\.(csv|tsv)$/i.test(f)).sort();
  const ingested = [];
  for (const f of files) {
    const full = path.join(inbox, f);
    try {
      const { run } = runIngest({ file: full, source: sourceFromFilename(f), dir, now });
      ingested.push({ file: f, rowsIn: run.rowsIn, inserted: run.inserted, updated: run.updated });
      log(`ingested ${f}: ${run.rowsIn} rows, ${run.inserted} new, ${run.updated} updated`);
      fs.renameSync(full, path.join(done, `${new Date(now).toISOString().replace(/[:.]/g, '-')}__${f}`));
    } catch (err) {
      // leave the file in the inbox so it is retried after the export is fixed
      ingested.push({ file: f, error: err.message });
      log(`FAILED ${f}: ${err.message}`);
    }
  }
  const result = runGrade({ dir, now, includeSynthetic });
  const report = writeReport(result, path.join(dir, 'report.html'));
  log(`graded: ${result.headline.openProblems} open problems; report ${report}`);
  return { ingested, openProblems: result.headline.openProblems, report, at: new Date(now).toISOString() };
}
