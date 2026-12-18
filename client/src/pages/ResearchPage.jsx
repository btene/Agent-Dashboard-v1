import { Link } from 'react-router-dom';
import { useApi } from '../lib/hooks.js';
import { Empty, ErrorBox } from '../components/ui.jsx';
import { DatasetSwitch, SyntheticBanner, useDataset, withDataset } from '../lib/opps.jsx';

export default function ResearchPage() {
  const [dataset, setDataset] = useDataset();
  const { data, error } = useApi(withDataset('/opportunities/research?limit=5', dataset));

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Research call list</h1>
          <p>Who to interview next about the top open problems, and five questions that would validate or kill each one.</p>
        </div>
        <DatasetSwitch dataset={dataset} onChange={setDataset} />
      </div>
      <div className="note-box" style={{ marginBottom: 16 }}>
        Recruit only users who consented to research contact, through that consented channel. This page lists segments and counts, never individuals.
      </div>
      <ErrorBox error={error} />
      {data && !data.available && <Empty icon="🗂️" title="Nothing graded yet">{data.hint}</Empty>}
      {data?.available && (
        <>
          <SyntheticBanner show={data.includesSynthetic} />
          <div className="stack">
            {data.items.map((r) => (
              <div key={r.opportunityId} className="card card-pad">
                <h2 style={{ marginTop: 0 }}>
                  #{r.rank} <Link to={withDataset(`/opportunities/${r.opportunityId}`, dataset)}>{r.label}</Link> <span className="muted small">({r.grade})</span>
                </h2>
                <div className="grid grid-2" style={{ gap: 12 }}>
                  <div className="small">
                    <div><strong>Interview:</strong> {r.segment}</div>
                    <div style={{ marginTop: 4 }}><strong>Recruit:</strong> {r.recruit}</div>
                  </div>
                  <div className="small">
                    <div><strong>Hypothesis:</strong> {r.hypothesis}</div>
                    <div style={{ marginTop: 4 }}><strong>Validated if:</strong> {r.validateIf}</div>
                    <div style={{ marginTop: 4 }}><strong>Killed if:</strong> {r.killIf}</div>
                  </div>
                </div>
                <ol className="questions">{r.questions.map((q) => <li key={q}>{q}</li>)}</ol>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
