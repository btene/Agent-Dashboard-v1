# User-signal pipeline: ingestion, grading and dashboard (Phases 1–3)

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
