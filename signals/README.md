# User-signal ingestion (Phase 1)

Turns exports of user feedback (support tickets, in-app feedback, cancellation surveys, feature requests) into one normalized, anonymized, tagged store. Later phases cluster and grade these signals into a ranked product call list.

> **Status:** built and tested on **synthetic** data only (`test/fixtures/signals-synthetic.csv`). No real user data has been ingested yet.

## Run it

```bash
npm run signals:ingest -- --file path/to/export.csv --source intercom --dry-run   # preview, writes nothing
npm run signals:ingest -- --file path/to/export.csv --source intercom             # write to the store
npm run signals:stats                                                            # counts by source, category, kind, severity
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
