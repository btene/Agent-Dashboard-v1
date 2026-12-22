# Strategy memo: where voice breaks and what to build next

**Status (2026-12-22): no real evidence has been graded yet.** This memo answers each question with what is actually known, which today is mostly *unknown*. It does not fill the gaps with guesses. The evidence-ranked version is generated from data by `npm run signals:memo` (see the last section). Re-run it after the first real export is ingested, and that version replaces sections 1–4 below.

## Evidence available today

| Source | What it contains | Usable as evidence? |
|---|---|---|
| This repo | A generic agent dashboard plus the signal pipeline built in Phases 1–4 (`signals/`). There is no Wispr product code, analytics, feature flags, support tooling or research notes. | No user evidence |
| `data/signals/` (real dataset) | Empty: no export has been ingested yet. | — |
| `data/signals-demo/` | 894 **synthetic** reports from `signals/synthetic.js`, used to test the method. | **No.** Generated data, never a finding |
| `signals/eval/labeled.jsonl` | 60 synthetic items written to test the tagger. | No (quality check only) |
| Connected tools checked in Phase 0 | Wispr Flow meetings, Gmail, Dropbox and Supabase had no user feedback. Intercom, Linear, Amplitude, Pendo, Slack, Notion, Atlassian, HubSpot and Gong were unreachable from this environment (proxy refused). Public review sites (App Store, Reddit, Product Hunt, G2) were blocked and were not scraped. | No |

**Measurement quality, measured:** the rule tagger scores 0.53 main-category accuracy, 0.43 severity and 0.13 kind on the eval set (`signals/eval/baseline.json`). When real data arrives, trust the user counts (measured) more than severity or bug-vs-request (estimated by the tagger).

## 1. What users try to get done with voice, and where Wispr breaks

**Unknown.** There are no graded reports. When there are, the generated memo tabulates each job (writing email, chat, code and prompts, documents, hands-free use, meetings) against the problem categories where it breaks, with report counts.

Usage by job will stay **unknown** even then. Problem reports show what people were doing *when it broke*, not how they use the product overall. That needs product analytics, which this repo doesn't have.

## 2. Product bets, ranked by evidence strength

**Not ranked: no evidence.** Below are the bets that will be tested and the rule for each. Ranking is mechanical so that nobody's favourite wins by default:

- **Strength** = ½ × the best open problem's grade (see `signals/README.md`) + ½ × reach, where reach = 33.3 × log10(1 + users). This keeps "3 loud reports vs 300 quiet ones" explicit.
- A bet with **fewer than 10 distinct users is not ranked**.
- A ranked bet with **strength below 55 is deprioritized**.
- Won't-fix problems don't count as evidence.

| Bet | Evidence that counts (problem categories) | Kill rule |
|---|---|---|
| Voice editing & commands | editing_commands | Under 10 users for 8 weeks, or concierge users use it less than once a day by week 2 |
| Personal context & memory | personalization | Preloaded vocabulary doesn't cut proper-noun corrections by at least a quarter |
| Works in every app (cross-app) | app_compatibility | Failures concentrate in 1–2 apps (then fix those apps instead) |
| Long-form & meetings | long_form, meetings | Long sessions are a small share and cut-off reports don't grow |
| Privacy & on-device | privacy | No blocked deal or security-review question found in sales/support records |
| New platforms & languages | platform_gaps, multilingual | Few waitlist sign-ups relative to reports after 4 weeks |
| *Core quality (not a new bet)* | accuracy, latency, formatting | Never killed. It is the yardstick new bets must beat |
| *Activation, pricing, accessibility (added)* | onboarding, pricing, accessibility | Under 10 users, or no common stall point when watching first runs |

The definitions, prototype ideas, metrics and experiments live in `BETS` in `signals/memo.js`.

## 3. The #1 bet: prototype, metric, cheapest experiment

**Undetermined.** Each bet has a pre-written plan in `signals/memo.js`, and the generated memo prints the plan for whichever bet ranks first. If "core quality" ranks first, it also prints the plan for the strongest *new* bet.

One gap applies whichever bet wins: **every "proves it worked" metric needs product instrumentation that doesn't exist in this repo** (e.g. correction rate after dictation, insertion success by app). The cheapest first experiments were picked because they need little or none: concierge tests with consented users, a "didn't insert" button, a waitlist page. Recruit only reporters who consented to research contact. The Research page lists them.

## 4. What not to build, and why

These hold before any data arrives:

- **Nothing on fewer than 10 users.** Small clusters are shown but never ranked. The weekly digest flags them if they grow.
- **No reversals of won't-fix decisions** unless the problem grows or the reasons change.
- **No growth hacks.** Nothing that raises usage without solving a reported problem (brief: "Focus on improving the product for users").
- **No features that need more user data than the problem requires.** For example, a memory feature must be opt-in, kept on the device where possible, and must not read text the user didn't dictate.
- **No ranking from the synthetic demo.** The demo exists to test the method. Its "findings" are generated and must not be quoted.

## How this memo becomes evidence-based

1. Export feedback as CSV (support tickets, in-app feedback, cancellation survey). Ingest it with `npm run signals:ingest -- --file <csv> --source <name>`, or drop it in `data/signals/inbox/<source>--<date>.csv`.
2. Run `npm run signals:refresh`, then `npm run signals:memo`.
3. Read `data/signals/strategy-memo.md`. Every number in it links to a graded problem in `report.html`, and every plan line is labelled as a plan.
4. Before acting on the #1 bet, hand-label 100–200 real signals and replace the eval set (`signals/README.md`, "Eval set"), so the tagger's error is measured on real phrasing.

To see the method on synthetic data: `npm run signals:demo && npm run signals:memo -- --demo`. The output carries a synthetic banner; don't cite it.
