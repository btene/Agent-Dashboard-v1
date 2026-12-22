import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApi } from '../lib/hooks.js';
import { number, shortDate } from '../lib/format.js';
import { useChartColors } from '../lib/theme.js';
import { ErrorBox } from '../components/ui.jsx';
import { ChartCard, StackedTimeBars } from '../components/charts.jsx';
import { GradeBadge, METHOD_HELP, StageBadge, SyntheticBanner, STAGE_LABEL, topEntries, useDataset, withDataset } from '../lib/opps.jsx';

function Counts({ title, counts }) {
  const rows = topEntries(counts, 8, []);
  if (!rows.length) return null;
  const total = rows.reduce((a, [, v]) => a + v, 0);
  return (
    <div>
      <div className="small muted" style={{ marginBottom: 4 }}>{title}</div>
      {rows.map(([k, v]) => (
        <div key={k} className="count-row small">
          <span className="count-label">{k}</span>
          <span className="count-bar"><span style={{ width: `${(100 * v) / total}%` }} /></span>
          <span className="num">{number(v)}</span>
        </div>
      ))}
    </div>
  );
}

export default function OpportunityDetailPage() {
  const { id } = useParams();
  const [dataset] = useDataset();
  const { data: o, error } = useApi(withDataset(`/opportunities/${id}`, dataset));
  const c = useChartColors();
  const [allRecords, setAllRecords] = useState(false);

  if (error) return <><Link to={withDataset('/opportunities', dataset)} className="small">← Opportunities</Link><ErrorBox error={error} /></>;
  if (!o) return <div className="muted">Loading…</div>;

  const g = o.grade;
  const timeline = o.timeline.map((t) => ({ date: t.weekStart, reports: t.reports }));
  const records = allRecords ? o.records : o.records.slice(0, 25);

  return (
    <>
      <Link to={withDataset('/opportunities', dataset)} className="small">← Opportunities</Link>
      <div className="page-header" style={{ marginTop: 8 }}>
        <div>
          <h1 className="row" style={{ gap: 10 }}><GradeBadge grade={g} /> {o.label}</h1>
          <p>#{o.rank} on the call list · {o.categoryLabel} · <StageBadge stage={o.stage} /></p>
        </div>
      </div>
      <SyntheticBanner show={o.includesSynthetic} />

      <div className="stack">
        <div className="card card-pad">
          <strong>Why this is a lead: </strong>{o.whyLead}
          {o.movedRecently.length > 0 && <div style={{ marginTop: 8 }}><span className="pill-moved">moved</span> {o.movedRecently.join('; ')}</div>}
          {o.outrankNote && <div className="note-box" style={{ marginTop: 10 }}>⚖ {o.outrankNote}</div>}
          {o.stageNote && <div className="note-box" style={{ marginTop: 10 }}>↺ {o.stageNote}</div>}
        </div>

        <div className="grid grid-tiles">
          <div className="card tile"><div className="label">Distinct users</div><div className="value">{number(o.evidence.users)}</div><div className="delta">{number(o.evidence.reports)} reports · {o.evidence.duplicates} duplicates excluded</div></div>
          <div className="card tile"><div className="label">Last 30 days</div><div className="value">{number(g.trend.last30)}</div><div className="delta">{g.trend.ratio}× the prior baseline ({g.trend.baselinePer30}/30d)</div></div>
          <div className="card tile"><div className="label">Blocks dictation</div><div className="value">{number(g.severityCounts.blocker)}</div><div className="delta">{g.severityCounts.heavy} heavy editing · {g.severityCounts.annoyance} annoyance</div></div>
          <div className="card tile"><div className="label">Consented to research</div><div className="value">{number(o.consentedForResearch)}</div><div className="delta">of {number(o.evidence.reports)} reporters</div></div>
        </div>

        <div className="card">
          <div className="card-header"><div><h2>Grade, line by line</h2><p>Each line is labelled by where its number comes from. Unknown lines are left out and their weight is spread over the rest.</p></div></div>
          <div className="table-wrap" style={{ padding: '8px 6px' }}>
            <table>
              <thead><tr><th>Line</th><th className="num">Weight</th><th className="num">Score</th><th className="num">Points</th><th>Method</th><th>Basis</th></tr></thead>
              <tbody>
                {g.lines.map((l) => (
                  <tr key={l.component}>
                    <td><strong>{l.component}</strong></td>
                    <td className="num">{l.weight.toFixed(2)}</td>
                    <td className="num">{l.score ?? '—'}</td>
                    <td className="num">{l.weighted ?? '—'}</td>
                    <td><span className={`method m-${l.method}`} title={METHOD_HELP[l.method]}>{l.method}</span></td>
                    <td className="small basis">{l.basis}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={3}><strong>Total</strong></td>
                  <td className="num"><strong>{g.total}</strong></td>
                  <td colSpan={2} className="small muted">{g.raw} {g.confidenceBasis}. {g.weightsUsed}.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-detail">
          <ChartCard title="Timeline" subtitle="Reports per week, last 13 weeks" height={200}
            table={{ columns: [{ key: 'date', label: 'Week of', format: shortDate }, { key: 'reports', label: 'Reports', num: true }], rows: [...timeline].reverse() }}>
            <StackedTimeBars data={timeline} series={[{ key: 'reports', label: 'Reports', color: c.series[0] }]} valueFormat={number} />
          </ChartCard>
          <div className="card card-pad stack" style={{ gap: 12 }}>
            <Counts title="Platform" counts={o.platforms} />
            <Counts title="Plan" counts={o.plans} />
            <Counts title="Segment" counts={o.segments} />
          </div>
        </div>

        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>What users said</h2>
          <p className="muted small">Anonymized excerpts, chosen most severe first and then most recent. Names, emails and other identifiers are removed at ingestion.</p>
          {o.quotes.map((q) => (
            <blockquote key={q.signalId} className="quote">
              “{q.text}”
              <cite>{q.source} · {q.date}{q.platform ? ` · ${q.platform}` : ''} · {q.severity}{q.lang && q.lang !== 'en' && q.lang !== 'und' ? ` · ${q.lang}` : ''}</cite>
            </blockquote>
          ))}
        </div>

        <div className="grid grid-2">
          <div className="card card-pad stack" style={{ gap: 12 }}>
            <h2 style={{ margin: 0 }}>Sources and shape</h2>
            <Counts title="Source" counts={o.sources} />
            <Counts title="Kind" counts={o.kinds} />
            <Counts title="Job to be done" counts={o.jtbd} />
            <Counts title="App version" counts={o.appVersions} />
            <Counts title="Language" counts={o.languages} />
            <div className="small muted">Cluster key <code>{o.key}</code> · {o.clusterMethod}{o.facetRule ? ` · rule ${o.facetRule}` : ''}<br />First seen {o.firstSeen.slice(0, 10)} · last seen {o.lastSeen.slice(0, 10)}<br />Status of reports: {Object.entries(o.stageCounts).map(([s, n]) => `${STAGE_LABEL[s] || s} ${n}`).join(', ')}</div>
          </div>
          <div className="card card-pad">
            <h2 style={{ marginTop: 0 }}>Related problems</h2>
            {o.related.length ? (
              <ul className="plain-list">
                {o.related.map((r) => (
                  <li key={r.id}><Link to={withDataset(`/opportunities/${r.id}`, dataset)}>{r.label}</Link>
                    <span className="muted small"> · grade {r.grade ?? '—'} · {STAGE_LABEL[r.stage] || ''}{r.sharedReports ? ` · ${r.sharedReports} reports mention both` : ' · same category'}</span></li>
                ))}
              </ul>
            ) : <p className="muted small">No related problems in this dataset.</p>}
          </div>
        </div>

        <div className="card">
          <div className="card-header"><div><h2>Source records</h2><p>Links back to the original records. Open them in your support tool for full context.</p></div></div>
          <div className="table-wrap" style={{ padding: '8px 6px' }}>
            <table>
              <thead><tr><th>Record</th><th>Source</th><th>Date</th><th>Status</th><th>Severity</th></tr></thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id}>
                    <td>{r.url ? <a href={r.url} target="_blank" rel="noreferrer">{r.sourceId} ↗</a> : r.sourceId}</td>
                    <td>{r.source}</td><td>{r.date}</td><td>{STAGE_LABEL[r.stage] || r.stage}</td><td>{r.severity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {o.records.length > records.length && <div style={{ padding: 10 }}><button className="btn sm ghost" onClick={() => setAllRecords(true)}>Show all {o.records.length}</button></div>}
          </div>
        </div>
      </div>
    </>
  );
}
