// Shared bits for the Opportunities / Research pages.
import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

export const STAGE_LABEL = { new: 'New', acknowledged: 'Acknowledged', in_progress: 'In progress', shipped: 'Shipped', wont_fix: "Won't fix" };
export const STAGES = Object.keys(STAGE_LABEL);
export const METHOD_HELP = {
  measured: 'Counted directly from the signals',
  estimated: 'Inferred from report text by a named rule',
  judgment: 'A human call from signals/judgments.json',
  unknown: 'No data; weight redistributed to the other lines',
};

const KEY = 'agentDashboard.oppDataset';

/** Which dataset to show: ?dataset= wins, then the last choice. Real is the default. */
export function useDataset() {
  const [params, setParams] = useSearchParams();
  const [stored, setStored] = useState(() => { try { return localStorage.getItem(KEY) || 'real'; } catch { return 'real'; } });
  const dataset = params.get('dataset') === 'demo' || params.get('dataset') === 'real' ? params.get('dataset') : stored;
  const set = useCallback((d) => {
    try { localStorage.setItem(KEY, d); } catch { /* storage unavailable */ }
    setStored(d);
    const next = new URLSearchParams(params);
    next.set('dataset', d);
    setParams(next, { replace: true });
  }, [params, setParams]);
  return [dataset, set];
}

export function DatasetSwitch({ dataset, onChange }) {
  return (
    <div className="segmented" role="tablist" aria-label="Dataset">
      <button className={dataset === 'real' ? 'active' : ''} onClick={() => onChange('real')}>Real data</button>
      <button className={dataset === 'demo' ? 'active' : ''} onClick={() => onChange('demo')}>Synthetic demo</button>
    </div>
  );
}

export function SyntheticBanner({ show }) {
  if (!show) return null;
  return <div className="banner-warn">Synthetic demo data: generated reports, not real user feedback. Nothing on this page describes real users.</div>;
}

export function GradeBadge({ grade }) {
  return <span className={`grade-badge g${grade.letter}`} title={`Grade ${grade.total} of 100`}>{grade.letter}<span className="grade-num">{grade.total.toFixed(1)}</span></span>;
}

export function StageBadge({ stage }) {
  return <span className={`badge stage-${stage}`}>{STAGE_LABEL[stage] || stage}</span>;
}

export function Sparkline({ timeline, width = 92, height = 22 }) {
  const max = Math.max(1, ...timeline.map((t) => t.reports));
  const w = width / timeline.length;
  return (
    <svg className="spark" width={width} height={height} role="img" aria-label={`Weekly reports, last ${timeline.length} weeks: ${timeline.map((t) => t.reports).join(', ')}`}>
      {timeline.map((t, i) => {
        const h = t.reports ? Math.max(2, (height * t.reports) / max) : 0;
        return <rect key={t.weekStart} x={i * w + 0.5} y={height - h} width={Math.max(1, w - 1.5)} height={h} rx="1"><title>{`Week of ${t.weekStart}: ${t.reports}`}</title></rect>;
      })}
    </svg>
  );
}

export const topEntries = (counts, n = 3, skip = ['unknown']) =>
  Object.entries(counts || {}).filter(([k]) => !skip.includes(k)).sort((a, b) => b[1] - a[1]).slice(0, n);

export function withDataset(path, dataset) {
  return `${path}${path.includes('?') ? '&' : '?'}dataset=${dataset}`;
}
