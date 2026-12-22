// Phase 5: strategy memo generated from graded evidence only.
//
//   npm run signals:memo            real data  -> data/signals/strategy-memo.md
//   npm run signals:memo -- --demo  synthetic  -> data/signals-demo/strategy-memo.md (bannered)
//
// Every number in the output comes from opportunities.json and links to the
// cluster it came from. Text that is not evidence (prototype ideas, metric
// definitions) is fixed in BETS below and labelled as a plan or estimate.
import fs from 'node:fs';
import path from 'node:path';

/** A bet is a hypothesis and the problem categories that would count as evidence for it. */
export const BETS = [
  {
    id: 'voice_editing', killIf: 'Kill if edit-intent reports stay under 10 users for 8 weeks, or the concierge group uses the command less than once a day by week 2.', name: 'Voice editing & commands', categories: ['editing_commands'], hypothesis: true,
    claim: 'Users want to change text by voice (fix, rewrite, undo, select), not only insert it.',
    prototype: 'An "edit mode" hotkey: dictate an instruction ("make that shorter", "change Tuesday to Thursday") that applies to the last dictation or the selection, with one-step undo.',
    metric: 'Share of dictation sessions that need a manual keyboard correction within 30 s of insertion, among users who try edit mode vs matched users who do not.',
    experiment: 'A concierge test: 10–15 consented users from the cluster get a build where one phrase ("scratch that") deletes the last insertion. Count uses per day and corrections avoided over 2 weeks.',
  },
  {
    id: 'personal_context', killIf: "Kill if preloaded vocabulary doesn't cut proper-noun corrections by at least a quarter, meaning the errors aren't about the user's own words.", name: 'Personal context & memory', categories: ['personalization'], hypothesis: true,
    claim: 'Accuracy fails most on the words that matter to a person: names, jargon and their own style.',
    prototype: 'Learn vocabulary automatically from words the user corrects after dictation, with a reviewable list they can edit or clear. Opt-in, kept on the device, and never reading text the user did not dictate.',
    metric: 'Correction rate on proper nouns and custom terms (edits touching words in the user\'s dictionary or contacts) per 1,000 dictated words, before vs after.',
    experiment: 'Ask consented users from the cluster for their 20 most-mangled terms, preload them by hand, and compare their correction rate for 2 weeks against their own prior 2 weeks.',
  },
  {
    id: 'cross_app', killIf: 'Kill as a platform bet (fix app by app instead) if failures concentrate in 1–2 apps rather than spreading across many.', name: 'Works reliably in every app (cross-app)', categories: ['app_compatibility'], hypothesis: true,
    claim: 'Dictation is only useful if text lands correctly wherever the cursor is.',
    prototype: 'Per-app insertion strategies (paste vs keystrokes vs accessibility API), chosen automatically and overridable, with an in-product "this didn\'t insert" report button.',
    metric: 'Insertion success rate per app (dictations followed by no retry/undo within 10 s), tracked for the top 20 apps by usage.',
    experiment: 'Add the "didn\'t insert" button to the current build (no new insertion code) to measure the failure rate by app before fixing anything.',
  },
  {
    id: 'long_form', killIf: "Kill if sessions over 2 minutes are a small share of usage and cut-off reports don't grow.", name: 'Long-form dictation & meetings', categories: ['long_form', 'meetings'], hypothesis: true,
    claim: 'Some users want to dictate for minutes at a time, or capture meetings, not just short messages.',
    prototype: 'A long-session mode with no cut-off, chunked processing and a resumable draft.',
    metric: 'Completion rate of dictations longer than 2 minutes (not cut off and not abandoned).',
    experiment: 'Log session length and cut-offs, without any content, for 2 weeks to size how many sessions run long at all before building anything.',
  },
  {
    id: 'privacy', killIf: 'Kill if no blocked deal or security-review question is found in sales/support records.', name: 'Privacy & on-device processing', categories: ['privacy'], hypothesis: true,
    claim: 'Some users or employers will not send voice to the cloud.',
    prototype: 'An offline / on-device mode for a limited model, clearly labelled with its accuracy trade-off.',
    metric: 'Team/enterprise deals blocked by data-handling review (from sales or support records), and activation in orgs that require it.',
    experiment: 'Before building, count blocked deals and security-review questions in sales/support records, and publish a clear data-handling page to see if it unblocks any.',
  },
  {
    id: 'platforms_languages', killIf: 'Kill a given platform/language if its waitlist gets few sign-ups relative to reports after 4 weeks.', name: 'New platforms & languages', categories: ['platform_gaps', 'multilingual'], hypothesis: true,
    claim: 'Users are blocked because their OS or language is not supported well.',
    prototype: 'Depends on which platform or language leads; e.g. mid-sentence language switching.',
    metric: 'Waitlist sign-ups and activation for the specific platform/language, not report volume alone.',
    experiment: 'A waitlist page per platform/language, linked from the reply to existing reports; measure sign-ups per week.',
  },
  {
    id: 'core_quality', killIf: 'Never killed; drops in priority once the top clusters stop growing in the weekly digest.', name: 'Core quality: accuracy, speed, formatting', categories: ['accuracy', 'latency', 'formatting'], hypothesis: false,
    claim: 'Not a new bet: the basics. Listed so new bets are compared against fixing what already exists.',
    prototype: 'Fix the specific failing cases in the top clusters (regressions first).',
    metric: 'Reports per 1,000 active users for the cluster, and the matching quality metric (latency p95, word error rate) if instrumented.',
    experiment: 'Reproduce the top cluster\'s cases, fix, and watch the weekly digest for the cluster to stop growing.',
  },
  {
    id: 'activation_value', killIf: 'Kill if onboarding/pricing problems stay under 10 users, or first-run observation shows no common stall point.', name: 'Activation, pricing & accessibility', categories: ['onboarding', 'pricing', 'accessibility'], hypothesis: false,
    claim: 'Not in the original list: people who never get started, leave over price, or depend on voice to use a computer.',
    prototype: 'Depends on the cluster: first-run permission flow, plan packaging, or reliability for users who rely on voice.',
    metric: 'Activation rate (first successful dictation within a day of install), and cancellation reasons by plan.',
    experiment: 'Watch 5 consented new users install and do a first dictation; count where each one stalls.',
  },
];

export const MIN_BET_USERS = 10; // below this a bet is "insufficient evidence", never ranked
const reachScore = (users) => Math.min(100, 33.3 * Math.log10(1 + users)); // same scale as the frequency line

const JTBD_LABELS = {
  hands_free_access: 'Use the computer hands-free / without typing',
  capture_meetings: 'Capture meetings and calls',
  write_code_prompts: 'Write code, prompts and technical text',
  write_email: 'Write email',
  write_messages: 'Write chat messages',
  write_documents: 'Write documents and long text',
  general_dictation: 'General dictation (job not stated)',
};

export function scoreBets(result) {
  return BETS.map((bet) => {
    const all = result.opportunities.filter((o) => bet.categories.includes(o.category));
    const open = all.filter((o) => o.open && o.stage !== 'wont_fix');
    const users = open.reduce((a, o) => a + o.evidence.users, 0);
    const best = open.reduce((b, o) => (!b || o.grade.total > b.grade.total ? o : b), null);
    const strength = best ? Math.round((0.5 * best.grade.total + 0.5 * reachScore(users)) * 10) / 10 : 0;
    return {
      ...bet, clusters: open, closed: all.filter((o) => !open.includes(o)), users, best,
      strength, ranked: users >= MIN_BET_USERS,
      consented: open.reduce((a, o) => a + (o.consentedForResearch || 0), 0),
    };
  }).sort((a, b) => (b.ranked - a.ranked) || (b.strength - a.strength));
}

export function jobsOf(result) {
  const jobs = {};
  for (const o of result.opportunities) {
    for (const [j, n] of Object.entries(o.jtbd || {})) {
      jobs[j] ??= { reports: 0, breaks: {} };
      jobs[j].reports += n;
      jobs[j].breaks[o.categoryLabel] = (jobs[j].breaks[o.categoryLabel] || 0) + n;
    }
  }
  return Object.entries(jobs).sort((a, b) => b[1].reports - a[1].reports);
}

const link = (o) => `[${o.label}](report.html#${o.id}) (${o.grade.letter} ${o.grade.total}, ${o.evidence.users} users)`;

export function renderMemo(result, { evalBaseline = null } = {}) {
  const L = [];
  const date = result.generatedAt.slice(0, 10);
  const bets = scoreBets(result);
  const ranked = bets.filter((b) => b.ranked);
  const totalUsers = result.input?.signals ?? null;

  L.push(`# Strategy memo: where voice breaks and what to build next (${date})`);
  if (result.includesSynthetic) L.push('', '> **SYNTHETIC DEMO DATA. Every number below comes from generated test data. This shows the method only; it is NOT a finding about real users.**');
  L.push('', `Source: \`opportunities.json\` generated ${result.generatedAt} from ${result.opportunities.length} graded problems. Each linked problem opens in \`report.html\` (same folder) and in the dashboard at \`/opportunities/<id>\`.`);
  if (evalBaseline) {
    const m = evalBaseline.metrics;
    L.push('', `**Read with care:** the tagger (${evalBaseline.taggerVersion}) scores main-category accuracy ${m.primary_category_accuracy}, severity ${m.severity_accuracy}, kind ${m.kind_accuracy} on the eval set (\`signals/eval/baseline.json\`). Grades lean on frequency, which is measured; the severity and bug-vs-request parts are estimates. Problems worded unusually are under-counted.`);
  }
  if (!result.opportunities.length) {
    L.push('', '**There is no graded evidence yet.** Every section below is empty by design rather than filled with guesses. Ingest an export (`npm run signals:ingest -- --file <csv> --source <name>` or drop it in `data/signals/inbox/`), then re-run `npm run signals:memo`.');
  }

  L.push('', '## 1. What users try to get done with voice, and where it breaks', '');
  const jobs = jobsOf(result);
  if (!jobs.length) L.push('_Unknown: no graded reports._');
  else {
    L.push('| Job (from report text, rules-v1) | Reports | Where it breaks most (reports) |', '|---|---:|---|');
    for (const [j, v] of jobs) {
      const breaks = Object.entries(v.breaks).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c} ${n}`).join(', ');
      L.push(`| ${JTBD_LABELS[j] || j} | ${v.reports} | ${breaks} |`);
    }
    L.push('', `Reports describe problems, so this shows what people were *doing when it broke*, not overall usage. Usage by job is **unknown**: there is no product analytics source.`);
    L.push('', `Biggest open problems by users: ${result.opportunities.filter((o) => o.open).sort((a, b) => b.evidence.users - a.evidence.users).slice(0, 5).map(link).join('; ')}.`);
  }

  L.push('', '## 2. Bets ranked by evidence strength', '');
  L.push(`Strength = ½ × best open problem's grade + ½ × reach (33.3 × log10(1 + users across the bet's open problems), the same scale as the grade's frequency line). Bets with fewer than ${MIN_BET_USERS} users are not ranked. User counts add across problems, so one person in two problems counts twice (upper bound). The bets marked "hypothesis" were the ones to test; the others were added because the data has them.`, '');
  L.push('| # | Bet | Strength | Users (≤) | Best evidence | Verdict |', '|---|---|---:|---:|---|---|');
  bets.forEach((b, i) => {
    const verdict = !b.ranked ? (b.users ? 'Not yet: insufficient evidence' : 'Not yet: no evidence')
      : b.strength < 55 ? 'Deprioritize: weak evidence' : i < 3 ? 'Keep: top 3' : 'Keep, after top 3';
    L.push(`| ${b.ranked ? i + 1 : '–'} | ${b.name}${b.hypothesis ? '' : ' *(added from data)*'} | ${b.ranked ? b.strength : '–'} | ${b.users} | ${b.best ? link(b.best) : '—'} | ${verdict} |`);
  });
  for (const b of ranked.slice(0, 5)) {
    L.push('', `**${b.name}.** ${b.claim} Evidence: ${b.clusters.map(link).join('; ')}.${b.best?.outrankNote ? ` Note: ${b.best.outrankNote}` : ''} ${b.killIf}`);
  }

  L.push('', '## 3. The #1 bet: prototype, metric, cheapest experiment', '');
  const top = ranked[0];
  const plan = (b) => L.push('', `- **Prototype (plan, not evidence):** ${b.prototype}`, `- **Metric that would prove it worked:** ${b.metric} *This repo has no product analytics, so this metric is unknown today; instrumenting it is step one.*`, `- **Cheapest first experiment:** ${b.experiment}`, `- **Kill rule:** ${b.killIf}`, `- **Who to ask:** ${b.consented} reporters in these problems consented to research contact. Recruit only them (see the Research page).`);
  if (!top) L.push('_No bet has enough evidence to be #1 yet._');
  else {
    L.push(`**${top.name}** (strength ${top.strength}).`);
    plan(top);
    const nextNew = ranked.find((b) => b.hypothesis);
    if (!top.hypothesis && nextNew) {
      L.push('', `#1 is fixing existing problems rather than a new capability, and that is the finding: on this evidence, fix the basics first. The strongest *new* bet is **${nextNew.name}** (strength ${nextNew.strength}):`);
      plan(nextNew);
    }
  }

  L.push('', '## 4. What not to build, and why', '');
  const out = [];
  for (const b of bets.filter((x) => x.ranked && x.strength < 55)) out.push(`- **${b.name} (for now):** strength ${b.strength}; best evidence ${link(b.best)}. Weak relative to the others; let the digest tell you if it grows.`);
  for (const b of bets.filter((x) => !x.ranked)) out.push(`- **${b.name}:** ${b.users ? `only ${b.users} users across ${b.clusters.map(link).join('; ')}` : 'no reports at all'}. Not enough evidence; revisit if the weekly digest flags growth.`);
  for (const o of result.opportunities.filter((x) => x.stage === 'wont_fix')) out.push(`- **${o.label}:** already decided won't-fix (${o.evidence.users} users). Keep it closed unless it grows or the decision's reasons change.`);
  for (const o of result.opportunities.filter((x) => x.open && x.category === 'other' && x.evidence.users < 5)) out.push(`- **${o.label}:** ${o.evidence.users} users, unclassified theme. Too small to act on.`);
  out.push('- **Anything that only grows usage without solving a reported problem** (growth hacks): out of scope by the brief.');
  L.push(...out);
  L.push('', `_Generated by \`npm run signals:memo\` from graded clusters only. Prototype and experiment text is a plan and fixed in \`signals/memo.js\`; numbers are from the data._`);
  return L.join('\n') + '\n';
}

export function runMemo({ dir, evalBaselineFile }) {
  const src = path.join(dir, 'opportunities.json');
  const result = fs.existsSync(src)
    ? JSON.parse(fs.readFileSync(src, 'utf8'))
    : { generatedAt: new Date().toISOString(), includesSynthetic: false, opportunities: [], headline: {} };
  const evalBaseline = evalBaselineFile && fs.existsSync(evalBaselineFile) ? JSON.parse(fs.readFileSync(evalBaselineFile, 'utf8')) : null;
  const md = renderMemo(result, { evalBaseline });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'strategy-memo.md');
  fs.writeFileSync(file, md);
  return { file, markdown: md };
}
