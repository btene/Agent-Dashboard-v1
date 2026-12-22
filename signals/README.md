# User-signal pipeline: ingestion, grading, dashboard and automation (Phases 1–4)

Turns exports of user feedback (support tickets, in-app feedback, cancellation surveys, feature requests) into one normalized, anonymized, tagged store. Later phases cluster and grade these signals into a ranked product call list.

> **Status:** built and tested on **synthetic** data only. No real user data has been ingested yet, so no finding from this code says anything about real Wispr Flow users.

## Run it

```bash
npm run signals:ingest -- --file path/to/export.csv --source intercom --dry-run   # preview, writes nothing
npm run signals:ingest -- --file path/to/export.csv --source intercom             # write to the store
npm run signals:stats                                                            # counts by source, category, kind, severity
npm run signals:grade -- --verbose                                               # ranked call list with line-by-line math
npm run signals:demo -- --verbose                                                # same, on generated SYNTHETIC data in data/signals-demo/
npm run signals:report                                                           # static HTML report: data/signals/report.html (--demo for the demo)
npm run dev                                                                      # dashboard: /opportunities and /research
```

If a column has an unusual name, map it: `--map text="Conversation body" --map createdAt="Opened (UTC)"`.

Re-running the same file is safe: unchanged rows are skipped, and rows whose content or status changed are updated in place.

## Input columns

Required: an id, a date and the text. Everything else is optional. Common aliases (`ticket_id`, `body`, `created`, `os`, `tier`…) are recognized; see `columns.js`. Any column not listed there (for example `customer_email`) is **ignored and never stored**.

| field | aliases include | stored as |
|---|---|---|
| sourceId | id, ticket_id, conversation_id | as-is (links back to the source) |
| createdAt | created_at, date, timestamp | ISO 8601 |
| text, title | body, message, feedback / subject | anonymized, max 2,000 chars |
| source | source, channel (or `--source`) | lowercase |
| url | url, link | kept only if http(s) |
| platform | platform, os, device | mac / windows / ios / android / web / linux |
| plan, segment, appVersion | tier, cohort, version | as-is |
| status | status, state | new / acknowledged / in_progress / shipped / wont_fix |
| researchConsent | research_consent, consent | boolean |
| userKey | user_id, customer_id | salted HMAC hash (`u_…`), never the raw id |

## Pipeline steps (each logs rows in / out / dropped-with-reason)

1. **parse**: RFC 4180 CSV (comma, tab or semicolon).
2. **map_columns**: lists ignored columns.
3. **validate**: drops `missing_id`, `empty_text`, `invalid_date`, `future_date`.
4. **dedupe_ids**: drops repeated ids within one file (keeps the first).
5. **skip_unchanged**: idempotency via a content hash.
6. **anonymize**: removes emails, phones, URLs, IPs, long numbers, @handles, greeting/sign-off/self-introduction names and mobile signatures; truncates to 2,000 chars.
7. **detect_language**: stopwords + script ranges; `und` when unsure.
8. **flag_near_duplicates**: MinHash/LSH, Jaccard ≥ 0.8. Flagged, not deleted. Different known users are never merged, because two people saying "it's slow" are two pieces of evidence.
9. **tag**: rule-based (`rules-v1`): pain categories (multi-label), kind (bug / missing_capability / unsupported_workflow / praise / unclear), severity (blocker / heavy / annoyance), job-to-be-done, plus the ids of the rules that fired.

Dropped rows are reported by CSV line number only; their text is never logged.

## Privacy

- Data lives in `data/signals/` (git-ignored). Raw exports should stay outside the repo too.
- The hashing salt is `SIGNALS_SALT`, or a random one created once at `data/signals/.salt`.
- Anonymization is best-effort regex: strip PII at the source when you can. Anything shown in a dashboard is additionally limited to short excerpts.
- Records from fixtures are marked `synthetic: true` and must never appear in real reports.

## Known limits (measured by the eval set in Phase 4)

- The rule tagger is a baseline. It misses paraphrases and can't judge severity from tone. An LLM tagger can plug in behind the same `tag()` interface and be scored on the same hand-labelled sample.
- Name redaction only catches names in greetings, sign-offs and "my name is …" patterns. A name mid-sentence ("I told Sarah") is not caught.

## Phase 2: clusters and grades

`npm run signals:grade` reads the store and writes `data/signals/opportunities.json`. Synthetic records are excluded unless `--include-synthetic` is passed.

### Clustering

The cluster key is **primary pain category × facet**:
- **Primary category:** when a report hits several categories, the most specific one wins (order in `cluster.js`, `PRIMARY_PRIORITY`). The others become "related" links.
- **Facet:** a named rule picks out the specific sub-problem. Examples: which app (`app_compatibility|vs code`), which language, "regression after update", "on-device / offline mode". Reports with no facet go to `category|*`.
- **Bug vs request is a breakdown, not a split.** "It misspells names" and "please add a dictionary" are one unmet need.
- **"Other" reports** are grouped by TF-IDF cosine similarity (≥ 0.3) so new themes surface. They're labelled `Other — theme: …` for a human to name or fold into a category.
- **Excluded from counts:** near-duplicates follow their original. Praise is counted separately and never becomes "open work".

Cluster keys are stable across runs, so you can attach judgments and track a cluster over time.

### Grade (0–100) and how to read it

| line | weight | method | how it's scored |
|---|---|---|---|
| frequency | 0.25 | measured | 33.3 × log10(1 + distinct users): 1 → 10, 9 → 33, 99 → 67, 999 → 100 |
| trend | 0.10 | measured | 50 + 25 × log2(last-30-day reports ÷ per-30-day baseline of the 60 days before); 50 = flat |
| severity | 0.20 | estimated | mean of blocker 100 / heavy editing 60 / annoyance 25 (rule tagger) |
| segment | 0.15 | measured or unknown | plan/segment points; **unknown** if under 30% of reports carry a plan or segment |
| risk | 0.10 | measured / estimated / unknown | share of reports from churn/cancel sources (measured) or saying they're cancelling/switching (estimated); 300 × share, capped at 100. **Never a dollar figure.** |
| effort | 0.10 | judgment | S 100 / M 60 / L 30 / XL 10, from `judgments.json` |
| fit | 0.10 | judgment | future 100 / table stakes 70 / adjacent 40, from `judgments.json` |

- **Unknown lines** get no score; their weight is spread over the lines that have data. The grade shows how much of the weight had data.
- **Evidence confidence:** the weighted sum is multiplied by 0.6 + 0.4 × log10(1 + users) / log10(11). That's 0.72 for 1 user, 0.82 for 3 and 1.0 for 10+, so a handful of loud reports is held back.
- **Outrank notes:** when a cluster ranks above one with at least 3× its users, the opportunity gets an `outrankNote` naming the lines that put it ahead.
- **Letters:** A ≥ 70, B ≥ 55, C ≥ 40, D below.
- **Ranking:** open work (new / acknowledged / in progress) ranks first.

### Stage and "moved recently"

**Cluster stage**, from its reports' statuses:
- `shipped` when at least half the reports are shipped **and** no open reports arrived in the last 30 days.
- If open reports did arrive after a fix, the cluster stays open and is flagged as a possible regression.
- `wont_fix` when at least half the reports are won't fix.
- Otherwise the most advanced open stage.

**Moved recently** means any of: first reported in the last 30 days, reports at least 2× the baseline, a status change in the last 30 days, or reopened after a fix.

### Judgments (`judgments.json`)

Effort and strategic fit can't come from feedback data. The category defaults are **placeholder estimates written without access to Wispr's codebase or team**. Replace them with engineering and product input, per cluster, under `clusters`:

```json
"clusters": { "latency|regression after update": { "effort": "S", "effortReason": "Bisected to one release; revert is small." } }
```

### Synthetic demo

`signals/synthetic.js` generates about 900 seeded fake reports across planted scenarios: a 300-user quiet formatting problem, a 4-user loud on-device request, a release regression, a fix that reopened, a cancel survey, Spanish text, praise and noise. The tests check that every scenario comes back as one cluster with its planted user count, and that the ranking rules hold. None of these numbers are findings.

## Phase 3: dashboard and report

**In the dashboard** (`npm run dev`, then open **Opportunities** in the sidebar):

- **Opportunities** (`/opportunities`):
  - Headline: open problems, problems that moved in the last 30 days, users behind open problems, top categories ranked by users.
  - Call list: grade, users, 30-day count, 13-week sparkline, stage, platforms and a "why this is a lead" line. Filter by stage, category, platform or "moved in 30 days".
  - Breakdowns by pain category, stage, platform, plan and segment. Every chart has a table view.
- **Opportunity detail** (`/opportunities/:id`):
  - Why it's a lead, plus any outrank or reopened notes.
  - The line-by-line grade, labelled by method.
  - Weekly timeline, anonymized quotes, and who's affected (platform, plan, segment, source, kind, job, app version, language).
  - Related problems and links to every source record.
- **Research call list** (`/research`):
  - For each of the top 5 open problems: the segment to interview, how many reporters consented, a hypothesis, "validated if" and "killed if", and five interview questions.
  - Recruitment is only through consented channels. The page never lists individuals.

A **Real data / Synthetic demo** switch picks the dataset. The two are never merged, and the demo always shows a synthetic banner.

**API** (behind the dashboard's API key, and listed in `/api/v1/manifest`):
- `GET /api/v1/opportunities?dataset=real|demo`
- `GET /api/v1/opportunities/:id`
- `GET /api/v1/opportunities/research?limit=5`

**Static report:** `npm run signals:report` writes one self-contained HTML file with no scripts and no external assets. It has the same headline, call list, breakdowns, research list and `<details>` drill-downs, and is safe to attach or share.

## Phase 4: automation, digest and eval

### Cadence

| Job | When | Command |
|---|---|---|
| Refresh: ingest any CSVs in `data/signals/inbox/`, re-grade, rewrite the report, save a dated snapshot | daily | `npm run signals:refresh` |
| Digest: compare with the snapshot from at least 6 days ago | weekly | `npm run signals:digest -- --notify` |
| Eval: tagging and clustering quality vs the committed baseline | on every change to rules, prompts or models (CI runs it on every push) | `npm run signals:eval` |

Re-grading runs daily even without new files, because trends and "moved recently" depend on the date.

**Inbox naming:** `data/signals/inbox/<source>--<anything>.csv` sets the source (e.g. `intercom--2026-12-21.csv`, `cancel_survey--dec.csv`). Other names get the source `csv`. Processed files move to `inbox/processed/`. A file that fails (e.g. a missing required column) stays in the inbox and the command exits 1. Ingestion is idempotent, so dropping the same export twice changes nothing.

**Option A: inside the dashboard server (off by default).**

```
SIGNALS_SCHEDULE=on          # turn it on
SIGNALS_REFRESH_HOUR=6       # UTC hour; refresh runs once a day at/after it
SIGNALS_DIGEST_DAY=1         # UTC weekday for the digest (0 = Sunday)
SIGNALS_DIGEST_WEBHOOK=...   # optional, Slack-compatible; posted only when the digest alerts
```

The server checks every 10 minutes and records runs in `data/signals/schedule.json`, so a restart doesn't repeat a job. Errors are recorded there too.

**Option B: cron** (on a machine that has the repo and `data/`):

```
0 6 * * *  cd /path/to/Agent-Dashboard-v1 && npm run -s signals:refresh >> data/signals/cron.log 2>&1
30 6 * * 1 cd /path/to/Agent-Dashboard-v1 && npm run -s signals:digest -- --notify >> data/signals/cron.log 2>&1
```

Real data is never processed in GitHub Actions: it lives in the git-ignored `data/` folder. `.github/workflows/test.yml` runs only the tests and the eval, on committed synthetic fixtures.

### Weekly digest: alert only on meaningful change

Output goes to `data/signals/digests/<date>.md` and `.json`. It contains labels, grades and counts only, never user text. The webhook fires only when `alert` is true. Otherwise the digest says "No meaningful change this week" and nothing is sent.

| Rule | Fires when |
|---|---|
| New problem | first seen since last week, still open, ≥ 5 distinct users |
| Spike | last week's reports ≥ 5 **and** ≥ 2.5× the average of the 4 weeks before. A release is named only if one app version is ≥ 60% of the problem's last 14 days **and** ≥ 25 points above that version's share across all problems in the same 14 days. This is a hint to check, not a cause. |
| Grade crossed | the grade crossed 55 (B) or 70 (A), in either direction |
| Reopened | a problem marked shipped is receiving new open reports |
| Shipped | a problem's stage became shipped, so confirm the fix and close the records |

Growth of ≥ 5 users and ≥ 20% is listed under "Growing (context, no alert)". Thresholds live in `RULES` in `digest.js`. The first run has no earlier snapshot, so it only sets the baseline.

**Gap:** the digest knows a fix shipped only from the `stage` column in your exports. There is no release log or changelog in this repo. If one exists, add it as a source so "shipped" doesn't depend on someone updating tickets.

### Eval set

`signals/eval/labeled.jsonl` has 60 items, each with the expected `pain` categories, `kind`, `severity` and a `problem` id (same id = same underlying problem). `npm run signals:eval` reports:

- pain-category precision, recall and F1 (micro), plus per-category scores
- main-category, kind and severity accuracy, with confusion matrices
- clustering pairwise precision, recall and F1 (do reports with the same `problem` land in the same cluster?)

The command fails (exit 1) if any metric drops more than 0.03 below `signals/eval/baseline.json`. After an intended change, run `npm run signals:eval -- --update-baseline` and commit the new baseline alongside the change. To test a model- or prompt-based tagger, call `evaluate(labels, { tagFn })` with a function returning `{ pain, kind, severity }`.

**Important limits of this eval set:**

- **The texts are synthetic.** They were written for this repo, deliberately phrased differently from the demo generator. They are not real user feedback.
- **The labels are not independent.** The same author (an AI assistant) wrote the labels and the tagger rules. Treat the scores as a regression alarm, not a measure of real-world quality.
- **Next step:** draw a random sample of 100–200 real, anonymized signals once real data exists. Have two people label it separately, check their agreement, then replace this file.

**Current baseline (`rules-v1`)** shows the rule tagger generalizes poorly to new phrasing:

- main category: 0.53
- pain F1: 0.54, with high precision (≈1.0 for most categories) and low recall
- kind: 0.13 (almost everything comes out `unclear`)
- severity: 0.43 (most heavy and blocker reports are called `annoyance`)
- cluster pairs: F1 0.29 (precision 0.62, recall 0.19)

In practice, rankings from rules-v1 *under-count* problems described in unfamiliar words, which pile up in "Other". It is precise about what it does tag. Severity and the bug-vs-request split are not reliable yet, so the grade's severity line should be read with that in mind. The rules were deliberately **not** tuned to this set: doing so would make the eval measure nothing. The next improvement is a better tagger (e.g. an LLM classifier) scored on human labels.

## Phase 5: strategy memo

`npm run signals:memo` writes `data/signals/strategy-memo.md` from `opportunities.json` only. It has four sections:

1. jobs vs where they break
2. bets ranked by evidence strength, with kill rules
3. the #1 bet's prototype, metric and cheapest experiment
4. what not to build

Bet definitions, plans and kill rules are in `BETS` in `memo.js`, labelled as plans. Every number links to a graded problem. With no data, every section says "unknown". `--demo` renders the synthetic dataset with a banner. The current written memo, with the state of evidence, is in `docs/strategy-memo.md`.
