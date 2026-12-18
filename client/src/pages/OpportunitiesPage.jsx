import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../lib/hooks.js';
import { number, ago } from '../lib/format.js';
import { useChartColors } from '../lib/theme.js';
import { Empty, ErrorBox } from '../components/ui.jsx';
import { ChartCard, CategoryBars } from '../components/charts.jsx';
import {
  DatasetSwitch, GradeBadge, Sparkline, StageBadge, SyntheticBanner, STAGE_LABEL, STAGES, topEntries, useDataset, withDataset,
} from '../lib/opps.jsx';

function sumInto(rows, entries) {
  for (const [k, v] of entries) rows[k] = (rows[k] || 0) + v;
  return rows;
}
const toRows = (m) => Object.entries(m).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

export default function OpportunitiesPage() {
  const [dataset, setDataset] = useDataset();
  const { data, error, loading } = useApi(withDataset('/opportunities', dataset));
  const c = useChartColors();
  const [filters, setFilters] = useState({ category: '', platform: '', stage: 'open', moved: false });
  const set = (k, v) => setFilters((f) => ({ ...f, [k]: v }));

  const all = data?.opportunities || [];
  const categories = useMemo(() => [...new Set(all.map((o) => o.categoryLabel))].sort(), [all]);
  const platforms = useMemo(() => [...new Set(all.flatMap((o) => Object.keys(o.platforms)))].filter((p) => p !== 'unknown').sort(), [all]);

  const shown = all.filter((o) =>
    (!filters.category || o.categoryLabel === filters.category) &&
    (!filters.platform || o.platforms[filters.platform]) &&
    (filters.stage === 'all' || (filters.stage === 'open' ? o.open : o.stage === filters.stage)) &&
    (!filters.moved || o.movedRecently.length));

  const open = all.filter((o) => o.open);
  const breakdown = useMemo(() => {
    const cat = {}; const plat = {}; const plan = {}; const seg = {};
    for (const o of open) {
      sumInto(cat, [[o.categoryLabel, o.evidence.users]]);
      sumInto(plat, Object.entries(o.platforms));
      sumInto(plan, Object.entries(o.plans));
      sumInto(seg, Object.entries(o.segments).filter(([k]) => k !== 'unknown'));
    }
    const stage = STAGES.map((s) => ({ name: STAGE_LABEL[s], value: all.filter((o) => o.stage === s).reduce((a, o) => a + o.evidence.users, 0), clusters: all.filter((o) => o.stage === s).length }));
    return { category: toRows(cat), platform: toRows(plat), plan: toRows(plan), segment: toRows(seg), stage };
  }, [all, open]);

  const header = (
    <div className="page-header">
      <div>
        <h1>Opportunities</h1>
        <p>Open user problems found in feedback, graded on evidence and ranked. Every grade shows its math.</p>
      </div>
      <div className="row">
        <Link className="btn ghost" to={withDataset('/research', dataset)}>Research call list →</Link>
        <DatasetSwitch dataset={dataset} onChange={setDataset} />
      </div>
    </div>
  );

  if (error) return <>{header}<ErrorBox error={error} /></>;
  if (loading && !data) return <>{header}<div className="muted">Loading…</div></>;
  if (data && !data.available) {
    return (
      <>
        {header}
        <Empty icon="🗂️" title={dataset === 'demo' ? 'No demo data yet' : 'No user signals graded yet'}>
          <p>{data.hint}</p>
          {dataset === 'real' && <p className="muted small">Want to see how it works first? Switch to <button className="link-btn" onClick={() => setDataset('demo')}>Synthetic demo</button>.</p>}
        </Empty>
      </>
    );
  }

  const h = data.headline;
  const barH = (n) => Math.max(140, n * 30 + 30);
  const tbl = (label, unit) => ({ columns: [{ key: 'name', label }, { key: 'value', label: unit, num: true, format: number }], rows: [] });

  return (
    <>
      {header}
      <SyntheticBanner show={data.includesSynthetic} />
      <div className="stack">
        <div className="grid grid-tiles">
          <div className="card tile"><div className="label">Open user problems</div><div className="value">{number(h.openProblems)}</div><div className="delta">{Object.entries(h.byStage).filter(([s]) => !['shipped', 'wont_fix'].includes(s)).map(([s, n]) => `${n} ${STAGE_LABEL[s].toLowerCase()}`).join(' · ')}</div></div>
          <div className="card tile"><div className="label">Moved in the last 30 days</div><div className="value">{number(h.movedLast30)}</div><div className="delta">new, spiking, reopened or status changed</div></div>
          <div className="card tile"><div className="label">Users behind open problems</div><div className="value">{number(open.reduce((a, o) => a + o.evidence.users, 0))}</div><div className="delta">a user can appear in several</div></div>
          <div className="card tile"><div className="label">Top pain categories</div><div className="value" style={{ fontSize: 17, lineHeight: 1.35, marginTop: 6 }}>{h.topCategories.slice(0, 3).map((t) => t.label).join(', ') || '—'}</div><div className="delta">by users</div></div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2>Call list</h2>
              <p>Generated {ago(data.generatedAt)} from {number(data.input.signals)} signals. {data.input.duplicates} near-duplicates and {data.input.praise} praise reports aren't counted as problems.</p>
            </div>
            <div className="row">
              <select style={{ width: 'auto' }} value={filters.stage} onChange={(e) => set('stage', e.target.value)} aria-label="Stage">
                <option value="open">Open work</option>
                <option value="all">All stages</option>
                {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
              </select>
              <select style={{ width: 'auto', maxWidth: 220 }} value={filters.category} onChange={(e) => set('category', e.target.value)} aria-label="Category">
                <option value="">All categories</option>
                {categories.map((x) => <option key={x}>{x}</option>)}
              </select>
              <select style={{ width: 'auto' }} value={filters.platform} onChange={(e) => set('platform', e.target.value)} aria-label="Platform">
                <option value="">All platforms</option>
                {platforms.map((x) => <option key={x}>{x}</option>)}
              </select>
              <label className="small check-label"><input type="checkbox" checked={filters.moved} onChange={(e) => set('moved', e.target.checked)} /> Moved in 30 days</label>
            </div>
          </div>
          <div className="table-wrap" style={{ padding: '8px 6px' }}>
            <table className="call-list">
              <thead>
                <tr>
                  <th className="num">#</th><th>Grade</th><th>Opportunity</th>
                  <th className="num" title="Distinct users">Users</th><th className="num" title="Reports in the last 30 days">30d</th>
                  <th>13 weeks</th><th>Stage</th><th>Where</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((o) => (
                  <tr key={o.id}>
                    <td className="num muted">{o.rank}</td>
                    <td><GradeBadge grade={o.grade} /></td>
                    <td className="opp-cell">
                      <Link to={withDataset(`/opportunities/${o.id}`, dataset)}><strong>{o.label}</strong></Link>
                      {o.movedRecently.length > 0 && <span className="pill-moved" title={o.movedRecently.join('; ')}>moved</span>}
                      <div className="muted small">{o.whyLead}</div>
                      {o.outrankNote && <div className="outrank small" title={o.outrankNote}>⚖ Ranked above a larger problem. <Link to={withDataset(`/opportunities/${o.id}`, dataset)}>See why</Link></div>}
                    </td>
                    <td className="num">{number(o.evidence.users)}</td>
                    <td className="num">{o.grade.trend.last30}</td>
                    <td><Sparkline timeline={o.timeline} /></td>
                    <td><StageBadge stage={o.stage} /></td>
                    <td className="small muted">{topEntries(o.platforms, 2).map(([k]) => k).join(', ') || '—'}</td>
                  </tr>
                ))}
                {!shown.length && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>No opportunities match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-2">
          <ChartCard title="Open problems by pain category" subtitle="Distinct users per category" height={barH(breakdown.category.length)}
            table={{ ...tbl('Category', 'Users'), rows: breakdown.category }}>
            <CategoryBars data={breakdown.category} series={[{ key: 'value', label: 'Users', color: c.series[0] }]} valueFormat={number} />
          </ChartCard>
          <ChartCard title="All problems by stage" subtitle="Users behind each stage, so filed-but-unaddressed need is visible" height={barH(5)}
            table={{ columns: [{ key: 'name', label: 'Stage' }, { key: 'clusters', label: 'Problems', num: true }, { key: 'value', label: 'Users', num: true, format: number }], rows: breakdown.stage }}>
            <CategoryBars data={breakdown.stage} series={[{ key: 'value', label: 'Users', color: c.series[0] }]} valueFormat={number} />
          </ChartCard>
          <ChartCard title="Open problems by platform" subtitle="Reports" height={barH(breakdown.platform.length)}
            table={{ ...tbl('Platform', 'Reports'), rows: breakdown.platform }}>
            <CategoryBars data={breakdown.platform} series={[{ key: 'value', label: 'Reports', color: c.series[0] }]} valueFormat={number} />
          </ChartCard>
          <ChartCard title="Open problems by plan" subtitle="Reports" height={barH(breakdown.plan.length)}
            table={{ ...tbl('Plan', 'Reports'), rows: breakdown.plan }}>
            <CategoryBars data={breakdown.plan} series={[{ key: 'value', label: 'Reports', color: c.series[0] }]} valueFormat={number} />
          </ChartCard>
          {breakdown.segment.length > 0 && (
            <ChartCard title="Open problems by user segment" subtitle="Reports where the segment is known" height={barH(breakdown.segment.length)}
              table={{ ...tbl('Segment', 'Reports'), rows: breakdown.segment }}>
              <CategoryBars data={breakdown.segment} series={[{ key: 'value', label: 'Reports', color: c.series[0] }]} valueFormat={number} />
            </ChartCard>
          )}
        </div>
      </div>
    </>
  );
}
