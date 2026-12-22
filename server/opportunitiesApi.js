// Read-only API over the graded opportunities written by `npm run signals:grade`.
// Two datasets, never mixed: `real` (data/signals) and `demo` (data/signals-demo,
// synthetic). Mounted after the API-key check, like every other private route.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { signalsDir } from '../signals/store.js';
import { buildResearchList } from '../signals/research.js';

export function datasetDir(dataset) {
  if (dataset === 'demo') return path.resolve(process.env.DATA_DIR || 'data', 'signals-demo');
  return signalsDir();
}

function load(dataset) {
  const file = path.join(datasetDir(dataset), 'opportunities.json');
  if (!fs.existsSync(file)) return null;
  const stat = fs.statSync(file);
  const cached = cache.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.data;
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  cache.set(file, { mtimeMs: stat.mtimeMs, data });
  return data;
}
const cache = new Map();

const HINT = {
  real: 'No graded data yet. Run `npm run signals:ingest -- --file export.csv` then `npm run signals:grade`.',
  demo: 'No demo data yet. Run `npm run signals:demo` to generate the synthetic demo.',
};

export function createOpportunitiesApi() {
  const r = express.Router();
  const dataset = (req) => (req.query.dataset === 'demo' ? 'demo' : 'real');

  r.get('/opportunities', (req, res) => {
    const ds = dataset(req);
    const data = load(ds);
    if (!data) return res.json({ dataset: ds, available: false, hint: HINT[ds] });
    // list view: drop per-record detail to keep the payload small
    const opportunities = data.opportunities.map(({ records, ...o }) => o);
    res.json({ dataset: ds, available: true, ...data, opportunities });
  });

  r.get('/opportunities/research', (req, res) => {
    const ds = dataset(req);
    const data = load(ds);
    if (!data) return res.json({ dataset: ds, available: false, hint: HINT[ds] });
    const limit = Math.min(Math.max(Number(req.query.limit) || 5, 1), 20);
    res.json({ dataset: ds, available: true, includesSynthetic: data.includesSynthetic, generatedAt: data.generatedAt, items: buildResearchList(data, { limit }) });
  });

  r.get('/opportunities/:id', (req, res) => {
    const ds = dataset(req);
    const data = load(ds);
    const o = data?.opportunities.find((x) => x.id === req.params.id);
    if (!o) return res.status(404).json({ error: 'Opportunity not found' });
    const byId = new Map(data.opportunities.map((x) => [x.id, x]));
    res.json({
      dataset: ds,
      includesSynthetic: data.includesSynthetic,
      generatedAt: data.generatedAt,
      weights: data.weights,
      ...o,
      related: o.related.map((rel) => ({ ...rel, grade: byId.get(rel.id)?.grade.total, stage: byId.get(rel.id)?.stage })),
    });
  });

  return r;
}
