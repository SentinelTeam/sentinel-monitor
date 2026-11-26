# Early signals: what people in a country talk about that the report does not have yet

Written 2026-10-30. Status: a first test run, a Countries page, and a daily job with its tables (migration 0019). Built and tested locally; not deployed, not run on real data (the page can show the test run's file instead).

## Goal

Analysts read the daily report and save some of its entries. Once a day, for each country with a tagged community, read a sample of the last 24 hours of its Reddit
comments and write at most a few **leads**: short, attributed, unverified things that people there report or react to, that look new, and that the report does not
already cover. Most days a country has none.

It is **not** a prediction. Commenters react to news that is already out somewhere; what this finds is the gap between what Reddit talks about and what our report has.

## The prompt

`analyze/prompts/early-signals.v1.md`. Input: the country, the 24-hour window, the country's kept items of the window and the two days before (id and the first 160
characters of the summary), and the comments. Output, up to 5 leads, each: headline, summary (attributed to commenters), why it matters, importance (1 to 10, as stage 2),
confidence, **coverage** and the ids of the supporting comments.

- `covered`: a kept item already reports the same event; the lead is not written.
- `related`: a reaction, follow-up or new angle on a kept item; written, with `related_item_ids` (the page links to them).
- `new`: nothing in the report is about it.

The comments are untrusted text; the prompt says to ignore instructions in them and to judge only what happened in the window, from clues in the text, not from the model's memory.

## The first test (2026-10-30)

`analyze/experiments/early-signals.ts`, rules frozen and committed (e59437a) before any answer was read: five countries (BRA, CHL, UKR, TUR, PHL) by ten days (20 to 29 October),
one call per window, `MODELS.review` at effort medium. Per window: 300 comments, the 150 with the highest stage 1 score (the near misses) and 150 by a fixed hash of the
id; at least 40 characters, cut at 400; up to 40 kept items.

- 50 calls, $3.73 (about 25k tokens in each; reasoning tokens made it more than the $2.5 estimated). Not in the spend ledger: the experiment writes nothing to the database.
- 50 leads: Ukraine 22, Brazil 17, Philippines 5, Chile 3, Turkey 3. No invented ids. Almost all confidence "medium"; one lead rated 8.
- Two leads checked by hand against the kept items: the Oryol plant strike (commenters 23 Oct, kept item enqueued 25 Oct 00:44 UTC) and the Starlink speeds restored (commenters
  24 Oct, kept item 25 Oct 08:45 UTC): about a day and about 20 hours ahead of the pipeline.
- **Not done:** reading all 50, control windows (quiet days), checking every lead against kept items published later, the quiet countries.

## The Countries page

`/countries?date=`, analysts and above (the leads are what commenters say, unchecked). Countries are cards, three to a row (two, then one, on narrow screens), the country with the best
lead first; a row of day links moves between the days that have leads. Each lead shows its score, headline, whether it is new to the report or adds to it, its confidence, the
summary, why it matters, the report items it adds to (links) and, behind a fold like the Digest's, the comments it rests on (subreddit, excerpt, link to the comment).

## The daily job

`analyze/early-signals-run.ts` (service `signals`, `pnpm analyze:signals`), off unless `EARLY_SIGNALS=on`; steps in `analyze/steps/early-signals.ts`, settings in `SIGNALS` (analyze/config.ts).
Once a day, after 06:00 UTC, for each country with a subreddit scoped `country:XXX`, for the last two days that have ended: if the day had at least 500 comments of 40 characters or more, the
model reads the same sample as the test run (150 highest stage 1 score and 150 by id hash) and the country's kept items, and writes up to 5 leads; a quieter day is marked and skipped.
`country_lead_runs` has one row per window and prompt (the window is not looked at twice; cost and counts are kept), `country_leads` one row per lead with the ids of the comments and the report items.
Leads the model calls `covered`, or whose ids it was not shown, are dropped. Cost: about $0.075 a window at the test run's prices, so about $1 a day for the 14 countries over 500 comments a day;
recorded in `llm_spend` as stage `signals` and counted toward `ANALYSIS_DAILY_CAP_USD`. Settings → Analysis has no row for it yet.

`api/country-leads/store.ts` reads the tables (`dbCountryLeads`); `COUNTRY_LEADS_FILE` makes the API read a file instead (`analyze/experiments/early-signals-export.ts`, for the first test run).

## Open

- A global cut of the day to a short list across countries (the model's own limit of 5 a country is only a safety net).
- Whether an analyst saves a lead: how "save" works in the report, and whether the page needs it.
- Control windows, and a baseline of what a country normally talks about (left out of v1).
- Quiet countries (Chile, Turkey, Philippines gave 3 to 5 leads in ten days), and the countries with too few comments to use (Spain, Iran, Russia: under 50 a day).
- A weak "related" link now and then (a lead tied to a report item that only shares the country): an embedding check against the day's kept items would catch it.
- A Settings → Analysis row for the model and spend of this job.
