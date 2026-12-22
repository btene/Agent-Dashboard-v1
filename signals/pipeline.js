// Ingestion pipeline: CSV rows -> normalized, anonymized, tagged signals.
//
//   parse -> map columns -> validate -> de-dup ids in file -> anonymize
//         -> skip unchanged (idempotency) -> language -> near-dup flag -> tag -> upsert
//
// Every step records how many items came in, went out, and why any were
// dropped, so an audit can account for every row. Dropped rows are reported
// by line number only; their text is never logged.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { parseCsv } from './csv.js';
import { buildColumnMap, applyColumnMap, normalizeDate, normalizePlatform, normalizeStage, normalizeBool } from './columns.js';
import { anonymizeText, hashUserKey } from './anonymize.js';
import { detectLanguage } from './language.js';
import { createDeduper } from './dedupe.js';
import { tag } from './tagger.js';
import { loadStore, saveStore, getSalt, signalsDir } from './store.js';

export const signalId = (source, sourceId) =>
  crypto.createHash('sha256').update(`${source}:${sourceId}`).digest('hex').slice(0, 20);

const contentHash = (row) =>
  crypto.createHash('sha256').update(JSON.stringify(Object.keys(row).sort().map((k) => [k, row[k]]))).digest('hex').slice(0, 16);

class StepLog {
  constructor() { this.steps = []; }
  record(step, inCount, outCount, dropped = {}, note) {
    const entry = { step, in: inCount, out: outCount };
    if (Object.keys(dropped).length) entry.dropped = dropped;
    if (note) entry.note = note;
    this.steps.push(entry);
    return entry;
  }
}

const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

/**
 * Pure core: no file IO. `existing` is the current list of stored signals.
 * Returns { signals (new or updated), log, droppedLines, columns }.
 */
export function processRows({ header, records, source: defaultSource = 'csv', columnOverrides = {}, salt, existing = [], now = Date.now(), synthetic = false }) {
  if (!salt) throw new Error('processRows needs a salt');
  const log = new StepLog();
  const droppedLines = {};
  const drop = (reason, line) => { (droppedLines[reason] ||= []).push(line); };

  log.record('parse', records.length, records.length);

  const columns = buildColumnMap(header, columnOverrides);
  if (columns.missingRequired.length) {
    const err = new Error(`Missing required column(s): ${columns.missingRequired.join(', ')}. Found: ${header.join(', ')}. ` +
      'Pass --map field=column to point at the right column.');
    err.columns = columns;
    throw err;
  }
  log.record('map_columns', records.length, records.length, {}, columns.ignored.length ? `ignored columns: ${columns.ignored.join(', ')}` : undefined);

  // validate
  const valid = [];
  const vDropped = {};
  for (const rec of records) {
    const row = applyColumnMap(rec, columns.map);
    const createdAt = normalizeDate(row.createdAt);
    let reason = null;
    if (!row.sourceId) reason = 'missing_id';
    else if (!row.text || row.text.replace(/\W/g, '').length < 3) reason = 'empty_text';
    else if (!createdAt) reason = 'invalid_date';
    else if (Date.parse(createdAt) > now + 86400_000) reason = 'future_date';
    if (reason) { bump(vDropped, reason); drop(reason, rec.__line); continue; }
    valid.push({ ...row, createdAt, __line: rec.__line, source: (row.source || defaultSource).toLowerCase().trim() });
  }
  log.record('validate', records.length, valid.length, vDropped);

  // duplicate ids inside this file: keep the first occurrence
  const seen = new Set();
  const unique = [];
  for (const row of valid) {
    const id = signalId(row.source, row.sourceId);
    if (seen.has(id)) { drop('duplicate_id_in_file', row.__line); continue; }
    seen.add(id);
    unique.push({ ...row, id });
  }
  log.record('dedupe_ids', valid.length, unique.length, unique.length < valid.length ? { duplicate_id_in_file: valid.length - unique.length } : {});

  // idempotency: skip rows whose content hasn't changed since the last ingest
  const byId = new Map(existing.map((s) => [s.id, s]));
  const changed = [];
  let unchanged = 0;
  for (const row of unique) {
    const { __line, id, ...fields } = row;
    const hash = contentHash(fields);
    const prev = byId.get(id);
    if (prev && prev.contentHash === hash) { unchanged++; continue; }
    changed.push({ row, hash, prev });
  }
  log.record('skip_unchanged', unique.length, changed.length, unchanged ? { unchanged } : {});

  // anonymize + enrich
  const redactionCounts = {};
  let truncated = 0;
  const prepared = changed.map(({ row, hash, prev }) => {
    const body = anonymizeText(row.text);
    const title = row.title ? anonymizeText(row.title).text : null;
    body.redactions.forEach((r) => bump(redactionCounts, r));
    if (body.truncated) truncated++;
    return {
      id: row.id,
      source: row.source,
      sourceId: row.sourceId,
      url: /^https?:\/\//i.test(row.url || '') ? row.url : null,
      createdAt: row.createdAt,
      platform: normalizePlatform(row.platform),
      plan: row.plan ? row.plan.toLowerCase() : null,
      segment: row.segment ? row.segment.toLowerCase() : null,
      appVersion: row.appVersion || null,
      stage: normalizeStage(row.status),
      stageChangedAt: prev && prev.stage !== normalizeStage(row.status) ? new Date(now).toISOString() : (prev?.stageChangedAt || null),
      researchConsent: normalizeBool(row.researchConsent),
      userKey: hashUserKey(row.userKey, salt),
      title,
      text: body.text,
      redactions: body.redactions,
      contentHash: hash,
      synthetic,
      firstIngestedAt: prev?.firstIngestedAt || new Date(now).toISOString(),
      ingestedAt: new Date(now).toISOString(),
    };
  });
  log.record('anonymize', changed.length, prepared.length, {},
    `redactions: ${JSON.stringify(redactionCounts)}; truncated to limit: ${truncated}`);

  // language
  const langs = {};
  for (const s of prepared) { s.lang = detectLanguage(s.text); bump(langs, s.lang); }
  log.record('detect_language', prepared.length, prepared.length, {}, `languages: ${JSON.stringify(langs)}`);

  // near-duplicates: flagged, not dropped
  const preparedIds = new Set(prepared.map((s) => s.id));
  const deduper = createDeduper(existing.filter((s) => !preparedIds.has(s.id)));
  let flagged = 0;
  for (const s of [...prepared].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const d = deduper.check(s);
    s.duplicateOf = d ? d.duplicateOf : null;
    s.duplicateSimilarity = d ? d.similarity : null;
    if (d) flagged++;
  }
  log.record('flag_near_duplicates', prepared.length, prepared.length, {}, `flagged as duplicate (kept, excluded from counts): ${flagged}`);

  // tag
  for (const s of prepared) s.tags = tag(s);
  log.record('tag', prepared.length, prepared.length);

  return { signals: prepared, log: log.steps, droppedLines, columns };
}

/** File-level entry point used by the CLI. */
export function runIngest({ file, source, columnOverrides, dryRun = false, synthetic, dir = signalsDir(), now = Date.now() }) {
  const raw = fs.readFileSync(file, 'utf8');
  const { header, records } = parseCsv(raw);
  const store = loadStore(dir);
  const salt = getSalt(dir, { create: !dryRun });
  const isSynthetic = synthetic ?? /synthetic/i.test(file);

  const result = processRows({ header, records, source, columnOverrides, salt, existing: store.data.signals, now, synthetic: isSynthetic });

  const index = new Map(store.data.signals.map((s, i) => [s.id, i]));
  let inserted = 0;
  let updated = 0;
  for (const s of result.signals) {
    if (index.has(s.id)) { updated++; } else { inserted++; }
  }
  const run = {
    at: new Date(now).toISOString(),
    file: file.split(/[\\/]/).pop(),
    source: source || 'from-column-or-csv',
    dryRun,
    synthetic: isSynthetic,
    rowsIn: records.length,
    inserted,
    updated,
    steps: result.log,
    droppedLines: result.droppedLines,
  };

  if (!dryRun) {
    for (const s of result.signals) {
      if (index.has(s.id)) store.data.signals[index.get(s.id)] = s;
      else store.data.signals.push(s);
    }
    store.data.runs.push(run);
    store.data.runs = store.data.runs.slice(-200);
    saveStore(store);
  }
  return { run, signals: result.signals, total: store.data.signals.length + (dryRun ? inserted : 0) };
}
