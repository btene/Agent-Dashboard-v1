// Static, self-contained HTML report of the call list. No scripts, no external
// assets: safe to attach or share. Drill-downs use <details>. Every number
// comes from opportunities.json; nothing is computed here that isn't there.
import fs from 'node:fs';
import path from 'node:path';
import { buildResearchList } from './research.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STAGE_LABEL = { new: 'New', acknowledged: 'Acknowledged', in_progress: 'In progress', shipped: 'Shipped', wont_fix: "Won't fix" };
const METHOD_LABEL = { measured: 'measured', estimated: 'estimated', judgment: 'judgment', unknown: 'unknown' };

function bars(rows, { unit = 'users' } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<table class="bars">${rows.map((r) => `<tr><th>${esc(r.label)}</th><td><span class="bar" style="width:${(100 * r.value) / max}%"></span></td><td class="num">${r.value.toLocaleString('en-US')} ${unit}</td></tr>`).join('')}</table>`;
}

function spark(timeline) {
  const max = Math.max(1, ...timeline.map((t) => t.reports));
  const w = 4;
  const h = 22;
  return `<svg class="spark" width="${timeline.length * (w + 2)}" height="${h}" role="img" aria-label="Weekly reports, last 13 weeks: ${timeline.map((t) => t.reports).join(', ')}">${timeline
    .map((t, i) => { const bh = Math.max(t.reports ? 2 : 0, (h * t.reports) / max); return `<rect x="${i * (w + 2)}" y="${h - bh}" width="${w}" height="${bh}" rx="1"><title>${t.weekStart}: ${t.reports}</title></rect>`; }).join('')}</svg>`;
}

export function breakdowns(opps) {
  const open = opps.filter((o) => o.open);
  const sumBy = (list, keyFn) => {
    const m = {};
    for (const o of list) for (const [k, v] of keyFn(o)) m[k] = (m[k] || 0) + v;
    return Object.entries(m).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  };
  return {
    category: sumBy(open, (o) => [[o.categoryLabel, o.evidence.users]]),
    platform: sumBy(open, (o) => Object.entries(o.platforms)),
    plan: sumBy(open, (o) => Object.entries(o.plans)),
    segment: sumBy(open, (o) => Object.entries(o.segments)).filter((r) => r.label !== 'unknown'),
    stage: Object.keys(STAGE_LABEL).map((s) => ({ label: STAGE_LABEL[s], value: opps.filter((o) => o.stage === s).reduce((a, o) => a + o.evidence.users, 0), clusters: opps.filter((o) => o.stage === s).length })),
  };
}

export function renderReport(result, { title = 'Product call list: open user problems' } = {}) {
  const opps = result.opportunities;
  const open = opps.filter((o) => o.open);
  const b = breakdowns(opps);
  const research = buildResearchList(result);
  const synth = result.includesSynthetic;

  const callList = open.map((o) => `
    <tr>
      <td class="num">${o.rank}</td>
      <td><span class="grade g${o.grade.letter}">${o.grade.letter}</span> ${o.grade.total}</td>
      <td><a href="#${o.id}">${esc(o.label)}</a>${o.movedRecently.length ? ' <span class="pill moved">moved</span>' : ''}<div class="muted">${esc(o.whyLead)}</div></td>
      <td class="num">${o.evidence.users}</td>
      <td class="num">${o.grade.trend.last30}</td>
      <td>${spark(o.timeline)}</td>
      <td>${esc(STAGE_LABEL[o.stage])}</td>
    </tr>`).join('');

  const drill = open.map((o) => `
    <details id="${o.id}">
      <summary><strong>#${o.rank} ${esc(o.label)}</strong> — <span class="grade g${o.grade.letter}">${o.grade.letter}</span> ${o.grade.total} · ${o.evidence.users} users · ${esc(STAGE_LABEL[o.stage])}</summary>
      <p>${esc(o.whyLead)}</p>
      ${o.movedRecently.length ? `<p><strong>Moved:</strong> ${esc(o.movedRecently.join('; '))}</p>` : ''}
      ${o.outrankNote ? `<p class="note">${esc(o.outrankNote)}</p>` : ''}
      ${o.stageNote ? `<p class="note">${esc(o.stageNote)}</p>` : ''}
      <h4>Grade, line by line</h4>
      <table class="lines"><thead><tr><th>Line</th><th class="num">Weight</th><th class="num">Score</th><th class="num">Points</th><th>Method</th><th>Basis</th></tr></thead><tbody>
      ${o.grade.lines.map((l) => `<tr><td>${l.component}</td><td class="num">${l.weight.toFixed(2)}</td><td class="num">${l.score ?? '—'}</td><td class="num">${l.weighted ?? '—'}</td><td><span class="m ${l.method}">${METHOD_LABEL[l.method]}</span></td><td>${esc(l.basis)}</td></tr>`).join('')}
      <tr><td colspan="3"><strong>Total</strong></td><td class="num"><strong>${o.grade.total}</strong></td><td colspan="2">${o.grade.raw} ${esc(o.grade.confidenceBasis)}; ${esc(o.grade.weightsUsed)}</td></tr>
      </tbody></table>
      <h4>What users said (anonymized excerpts)</h4>
      ${o.quotes.map((q) => `<blockquote>“${esc(q.text)}”<cite>${esc(q.source)} · ${q.date}${q.platform ? ' · ' + esc(q.platform) : ''} · ${q.severity}</cite></blockquote>`).join('')}
      <h4>Who</h4>
      <p>Platforms: ${fmt(o.platforms)}<br>Plans: ${fmt(o.plans)}<br>Segments: ${fmt(o.segments)}<br>Sources: ${fmt(o.sources)}${Object.keys(o.appVersions).length ? `<br>App versions: ${fmt(o.appVersions)}` : ''}<br>Kinds: ${fmt(o.kinds)}</p>
      <p class="muted">Cluster key <code>${esc(o.key)}</code> · ${esc(o.clusterMethod)} · first seen ${o.firstSeen.slice(0, 10)}, last seen ${o.lastSeen.slice(0, 10)}</p>
      ${o.related.length ? `<p>Related: ${o.related.map((r) => `<a href="#${r.id}">${esc(r.label)}</a>`).join(' · ')}</p>` : ''}
      <h4>Source records (${o.records.length})</h4>
      <p class="records">${o.records.slice(0, 200).map((r) => (r.url ? `<a href="${esc(r.url)}" rel="noreferrer">${esc(r.sourceId)}</a>` : esc(r.sourceId))).join(' ')}${o.records.length > 200 ? ` … +${o.records.length - 200} more in opportunities.json` : ''}</p>
    </details>`).join('');

  const researchHtml = research.map((r) => `
    <div class="card">
      <h3>#${r.rank} ${esc(r.label)} <span class="muted">(${esc(r.grade)})</span></h3>
      <p><strong>Interview:</strong> ${esc(r.segment)}<br><strong>Recruit:</strong> ${esc(r.recruit)}</p>
      <p><strong>Hypothesis:</strong> ${esc(r.hypothesis)}<br><strong>Validated if:</strong> ${esc(r.validateIf)}<br><strong>Killed if:</strong> ${esc(r.killIf)}</p>
      <ol>${r.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>
    </div>`).join('');

  const shipped = opps.filter((o) => !o.open);

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#fbfbfa;--surface:#fff;--text:#1d1d1f;--muted:#6b6b70;--border:#e4e4e2;--accent:#2a5bd7;--warn:#b54708;--good:#067647}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--surface:#1c1c1f;--text:#ececef;--muted:#9a9aa1;--border:#2c2c30;--accent:#7aa2ff;--warn:#f5a35c;--good:#5fd39a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 20px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:36px 0 12px}h3{font-size:15px;margin:0 0 8px}h4{margin:18px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.muted{color:var(--muted);font-size:12.5px}.banner{padding:10px 14px;border-radius:8px;background:color-mix(in srgb,var(--warn) 15%,transparent);color:var(--warn);font-weight:600;margin:12px 0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.tile,.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:14px 16px}.tile .v{font-size:28px;font-weight:650}
.card{margin-bottom:12px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px 8px;border-bottom:1px solid var(--border);vertical-align:top}th{font-size:12px;color:var(--muted);font-weight:600}.num{text-align:right;font-variant-numeric:tabular-nums}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}.bars th{width:34%;font-weight:500;color:var(--text);font-size:13px}.bars td{border:0;padding:4px 6px}.bar{display:inline-block;height:10px;border-radius:0 4px 4px 0;background:var(--accent)}
.grade{display:inline-block;min-width:20px;text-align:center;border-radius:5px;font-weight:700;font-size:12px;padding:1px 5px;color:#fff}.gA{background:#067647}.gB{background:#2a5bd7}.gC{background:#8a6d00}.gD{background:#6b6b70}
.pill{font-size:11px;border-radius:999px;padding:1px 7px;border:1px solid var(--border)}.moved{color:var(--warn);border-color:var(--warn)}
details{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:10px 16px;margin-bottom:8px}summary{cursor:pointer}
.lines td,.lines th{font-size:12.5px}.m{font-size:11px;border-radius:4px;padding:1px 6px;background:color-mix(in srgb,var(--muted) 18%,transparent)}.m.measured{background:color-mix(in srgb,var(--good) 18%,transparent)}.m.unknown{background:color-mix(in srgb,var(--warn) 18%,transparent)}
blockquote{margin:8px 0;padding:8px 12px;border-left:3px solid var(--accent);background:color-mix(in srgb,var(--accent) 6%,transparent)}cite{display:block;font-style:normal;color:var(--muted);font-size:12px;margin-top:4px}
.note{padding:8px 12px;border-radius:6px;background:color-mix(in srgb,var(--warn) 10%,transparent)}.records{font-size:12px;word-break:break-word}.records a{margin-right:6px}.spark rect{fill:var(--accent)}a{color:var(--accent)}code{font-size:12px}
</style></head><body><main>
<h1>${esc(title)}</h1>
<div class="muted">Generated ${esc(result.generatedAt)} from ${result.input.signals.toLocaleString('en-US')} signals (${result.input.duplicates} near-duplicates and ${result.input.praise} praise reports not counted as problems).</div>
${synth ? '<div class="banner">SYNTHETIC DEMO DATA. These are generated reports, not real user feedback. Nothing here describes real users.</div>' : ''}
<div class="tiles" style="margin-top:16px">
  <div class="tile"><div class="muted">Open user problems</div><div class="v">${result.headline.openProblems}</div></div>
  <div class="tile"><div class="muted">Moved in the last 30 days</div><div class="v">${result.headline.movedLast30}</div></div>
  <div class="tile"><div class="muted">Users behind open problems</div><div class="v">${open.reduce((a, o) => a + o.evidence.users, 0).toLocaleString('en-US')}</div></div>
  <div class="tile"><div class="muted">Top pain category</div><div class="v" style="font-size:18px">${esc(result.headline.topCategories[0]?.label || '—')}</div><div class="muted">${result.headline.topCategories[0]?.users || 0} users</div></div>
</div>

<h2>Call list</h2>
<p class="muted">Ranked by grade (0–100). Each grade is a weighted sum of labelled lines: measured, estimated, judgment or unknown. Unknown lines are left out, not guessed. Open a row below for the math. Users can appear in more than one problem.</p>
<div class="card" style="padding:4px 8px"><table><thead><tr><th class="num">#</th><th>Grade</th><th>Opportunity</th><th class="num">Users</th><th class="num">30 days</th><th>13 weeks</th><th>Stage</th></tr></thead><tbody>${callList}</tbody></table></div>

<h2>Breakdowns (open problems)</h2>
<div class="grid2">
  <div class="card"><h3>By pain category</h3>${bars(b.category)}</div>
  <div class="card"><h3>By stage (all problems)</h3>${bars(b.stage.map((s) => ({ label: `${s.label} (${s.clusters})`, value: s.value })))}</div>
  <div class="card"><h3>By platform</h3>${bars(b.platform, { unit: 'reports' })}</div>
  <div class="card"><h3>By plan</h3>${bars(b.plan, { unit: 'reports' })}</div>
  ${b.segment.length ? `<div class="card"><h3>By segment</h3>${bars(b.segment, { unit: 'reports' })}</div>` : ''}
</div>

<h2>Research call list</h2>
<p class="muted">Segments to interview next and the five questions that would validate or kill each top opportunity. Recruit only through consented research channels. This list never names individuals.</p>
${researchHtml}

<h2>Drill-down</h2>
${drill}
${shipped.length ? `<h2>Closed (shipped or won't fix)</h2><table>${shipped.map((o) => `<tr><td>${esc(o.label)}</td><td>${esc(STAGE_LABEL[o.stage])}</td><td class="num">${o.evidence.users} users</td></tr>`).join('')}</table>` : ''}
<h2>How to read this</h2>
<p class="muted">Weights: ${Object.entries(result.weights).map(([k, v]) => `${k} ${v}`).join(', ')}. Effort and fit are human judgments from <code>signals/judgments.json</code>. Severity comes from a rule-based tagger and is an estimate. Retention risk is never expressed in money. Quotes are anonymized, truncated excerpts.</p>
</main></body></html>
`;
}

const fmt = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)} ${v}`).join(', ') || '—';

export function writeReport(result, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, renderReport(result));
  return file;
}
