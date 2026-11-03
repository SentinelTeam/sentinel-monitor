# Analysis pipeline: design

**Status:** implemented 2026-10-08 (see [analyze/README.md](../../analyze/README.md)); never run on real items or the real model. **Agreed in conversation:** the shape (items → stage 1 → stage 2 → report), item state in one table, items enqueued by scanning, one report a day, no stories for now. **Chosen while building, not discussed:** the defaults under "Decided while building". **Still open:** the questions at the end.
**The stories design** ([analysis-stories.md](analysis-stories.md)) is built too (triage → attach to stories → story update, driven by a window of time per run) but no longer runs: `pnpm analyze` starts this pipeline. **Stories are expected to be the end state.** This redesign is the step before them: it makes the item the unit of work and ends in a report without stories. Stories slot in later between stage 2 and the report (stage 2's `ready` items are what attach would take).
**Diagram:** [analysis-pipeline.html](analysis-pipeline.html) (open in a browser).

## Goal

Every day, one report: what happened in the last day that an analyst of global risks should know, written from the items the collectors stored (news, Reddit posts and comments, tweets). Reading it takes minutes, and every point links to the items behind it.

## Why change what was built

The stories pipeline walks a *window of time* ("everything collected since the last run"). That makes the run the unit of work, and a run that half-fails has to be redone as a whole. Today a failed LLM call is logged, the run still finishes `done`, the window moves on, and those items are never processed again (status.md item 9). Reusing earlier runs' labels (`priorLabels`, `attachedKeys`) patches the opposite case.

The redesign makes **the item the unit of work**. Each item carries its own state. What is not done is whatever has not reached the end. A failure leaves the item where it was, and the next loop picks it up. There is no cursor.

## The shape

```
items → [enqueue] → stage 1 → stage 2 → report
                    cheap     full text   one job a day
```

| Step | Input | Does | Output |
|---|---|---|---|
| **Enqueue** | source tables | Adds a row to `analyzable_items` for every item not in it yet. Applies the rules (deleted, bot, too short, duplicate retweet) and records those items as `skipped`. News is enqueued only once `text_status` is not `pending` (collect/news_text). | one row per item, state `pending_1` |
| **Stage 1** | title + the first 600 characters, 25 items per call, a post with its new comments | Cheap model: relevant or not, score 1–10, desks (scopes), a short reason | `pending_2` or `rejected_1` |
| **Stage 2** | one item with its full text (news: the fetched article) | Stronger model: a 2–3 sentence summary, an importance score 1–10, the desks confirmed | `ready` or `rejected_2` |
| **Report** | every item in state `ready` | Groups items about the same development, orders them, writes the report, validates every link | a row in `digests`; the items become `reported` |

**No stories in this step.** The report groups items itself, inside the report call. The story tables and code stay in the repository, and nothing runs them. Adding stories later means a stage between stage 2 and the report that attaches `ready` items; the item states and leases here do not change for that.

## Item state

`analyzable_items` stops being a view and becomes a table: one row per item that analysis knows about, and where that item is. (Nothing reads the view today: `analyze/items.ts` has its own four-way `UNION`. Only the docs mention it.) The columns (names are a proposal):

- **Which item:** `kind` and the same exclusive arc the other tables use (`news_article_id`, `reddit_post_id`, `reddit_comment_id`, `tweet_id`), unique per item.
- **State:** `skipped` · `pending_1` · `rejected_1` · `pending_2` · `rejected_2` · `ready` · `reported` · `failed`, with `skip_reason`.
- **Stage 1 output:** `relevant`, `score_1`, `scopes text[]`, `reason_1`, `model_1`, `prompt_1`.
- **Stage 2 output:** `summary`, `importance`, `reason_2`, `model_2`, `prompt_2`, `text_chars` (how much text the model saw).
- **Report:** `report_id` (the `digests` row).
- **Work bookkeeping:** `attempts`, `last_error`, `lease_owner`, `lease_expires_at`, `enqueued_at`, `updated_at`.

**The table holds identity and state, not the item's text.** The text stays in the source tables and is read by joining on `kind` and the item's id when a batch is claimed. Copying it would double the storage (about 130,000 items a day), would go stale (the text service replaces news bodies, Reddit posts are edited), and would put every collector's data in two places to keep in step. The one thing a copy would give is a record of exactly what the model saw; `text_chars` and the model and prompt versions cover most of that. Revisit if it is ever needed, perhaps for items that pass stage 1 only.

`item_labels` is replaced by the stage 1 columns. It stays in the schema and is not written to.

## Concurrency (the rules)

1. **Claim by lease.** A worker takes a batch with `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED LIMIT n) RETURNING …`, setting `lease_owner` and `lease_expires_at`. Two workers never get the same item.
2. **No session locks.** The server connects through PgBouncer in transaction mode, where session-level locks do not work, and a lock cannot be held across an LLM call. Leases are rows.
3. **Write only with the lease.** A result is written with `WHERE id = … AND lease_owner = me`. A worker whose lease expired and was taken over by another cannot overwrite the new result (it is a "fencing" check).
4. **A crash costs nothing but a delay.** An expired lease makes the item claimable again.
5. **Two kinds of failure.** The provider failing (429, 5xx, timeout) releases the lease, backs off and does *not* count an attempt. An answer that does not match the schema counts an attempt. After 3 the item is `failed` with `last_error`. Nothing is dropped silently. Stage 1 and stage 2 ask the model once per attempt (`ANALYSIS_ANSWER_TRIES`, since 2026-11-02); before, the call retried a bad answer 3 times too, so one bad item cost up to 9 paid calls.
6. **Stages 1 and 2 are per item**, so several workers of each can run at once, in one process or several. A deploy always briefly runs two containers, so this is designed in.
7. **The report is one job behind one lease**, named `report`.
8. **The report is state-based, not time-based.** It takes every `ready` item when it starts, and marks them `reported` in the same transaction that stores the report. An item that becomes ready late goes into the next report. Nothing is missed and nothing is repeated.

## Workers

- Stage 1 and stage 2 workers are generic: each loop picks the most valuable kind that has something waiting (news, then tweets, then Reddit posts, then comments: `PIPELINE.kindPriority`), claims a batch of that kind, and works it. That balances tweets, Reddit and news without a process per source.
- Items are claimed **newest first** in a backlog, so the report stays fresh (to confirm, below).
- Cost is recorded per LLM call in a ledger table, and the daily cap is its sum for the day. A worker checks it before claiming.

## The report

- One a day, over what is `ready` when it runs. The reading pages already use days that run 06:00 → 06:00 UTC (`api/contract.ts`); the report runs after 06:00 UTC.
- Made in two steps. *Map:* the items are split by desk and the model writes each desk's section, grouping items about the same development and giving each point links to its items. *Reduce:* a final call writes the headline summary and orders the sections.
- Every link must be an item that was sent; anything else is dropped before saving.
- Stored in `digests` (`content jsonb`, validated with zod before insert). `digests.run_id` points at a `runs` row for the report job (cost, counts).
- The reading API and pages are built on stories (`api/contract.ts`: `ReportStory`, sections of stories, the story page). A report of items needs a new response shape and a new page.

## Decided while building (2026-10-08)

**Changed 2026-10-09 (evening):** the daily report takes the items *published* in its window, not every item that is `ready`. After the GDELT and tweet backfills `ready` held items from a week of days, and a state-based report would have called all of them "10 Oct". The state-based version of the design (rule 8: take every ready item and mark them in one transaction) still holds inside a window: the ready ones in the window are marked `reported`; `ready` items of other days wait for their own day's report.

**Changed 2026-10-09:** workers took the kind with the biggest backlog, which was always Reddit comments (93% of the volume, 0.6% of the yield), so news and tweets were starved and the first full digest was 62 comments out of 67 items. They now take kinds in order of value.

Defaults chosen to get it running; all in `PIPELINE` in `analyze/config.ts` and to be replaced by measurements.

- Stage 1 passes at score ≥ 5; stage 2 at importance ≥ 6; stage 2 sends one item per call, with up to 6,000 characters of text.
- Backlog order: newest first. A `failed` item stays failed until reset by hand (SQL in analyze/README.md).
- An item is listed once in the report, under the biggest of its desks that day; "other" when it has none.
- **The report waits for items still in stage 1 or 2 that were enqueued before the day's end, for up to two hours.** Found by the end-to-end test: without it the report was due as soon as the first items were `ready`, and made a partial report with the rest still in flight.
- A post's comments are no longer guaranteed to travel in one stage 1 call: batches are claimed by kind, and a comment whose post is not in the batch gets the post's title as context.
- Stage 1 and 2 count a model that skips an item as a bad answer for that item.

## The weekly report (built 2026-10-10, first version)

**Decided with the user:** built from the daily reports, not from items; once a week, Friday night; stored apart from `digests` so the daily list stays daily. **Chosen while building:** the week is the 7 daily reports ending on that Friday's report (Saturday to Friday dates); a new table `weekly_digests`; storylines refer to daily points and keep no items; the model groups a desk's points across the days (map), then writes the top (reduce). **Added 2026-10-10:** big desks are grouped by headline first; severity, regions and the source mix are computed from the items; the top storylines and the week in brief are written with a source for each sentence (`claims`, `summaryClaims`; the model matches sentences to sources, the code only checks the ids were offered). **Topic weeklies (2026-10-10):** the same job with a topic (`ai` first): the daily points with an item tagged with the topic's scope, filed under the topic's own subcategories, with key themes and a bottom line (a watchlist and emerging patterns were left out on purpose: they invite speculation). **Open:** whether to also feed it the items no daily report has (the daily's cap of 600 drops the least important of a busy day); desks (it inherits the daily's biggest-desk rule); the reading page and API; a calendar week instead of "Saturday to Friday". Why from the dailies: seven digests are about 1,100 points, one or two calls and a few cents; going back to the 5-7k items of a week would repeat the daily grouping. Code: `analyze/steps/weekly.ts`, how to run it: [analyze/README.md](../../analyze/README.md).

## Open questions


1. **Thresholds.** Whether 5 and 6 are right. Pick from a measured sample of real items, not by guess.
2. **Stage 2 models and batch size.** One item per call, or about 5? Which model?
3. **Backlog order.** Newest first today.
4. **A `failed` item.** Stays `failed` until someone resets it, or retries after a day.
5. **Report size.** How many items at most go into one report call, and what the desk sections do when a desk has hundreds.
6. **Items of several desks.** Listed in each desk's section, or once in the first.
7. **Late news.** Whether a report may be re-generated for a day (a second `digests` row for the same date).
8. **What happens to the story code and tables.** Left in place for now.

## The built version

Rules → triage (`analyze/lib/triage.ts`) → attach to stories per desk (`stories/attach.ts`) → story update (`stories/update.ts`), in runs of 15 minutes over a window of time, with a per-run and a daily cost cap and catch-up mode. The built code is described by itself in `analyze/` and by [analyze/README.md](../../analyze/README.md). Known problems: items lost on a failed LLM call (status.md item 9), duplicate stories, discussion threads becoming stories (`triage.v2`).

## Needs

- `OPENROUTER_API_KEY` in `.env`.
