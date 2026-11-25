# Analysis pipeline: design

## Main outputs

- Every day, one report: what happened in the last day that an analyst of global risks should know, written from the items the collectors stored (news, Reddit posts and comments, tweets). Reading it takes minutes, and every point links to the items behind it.

- A weekly report composed of the daily reports

## The shape

![Items go through enqueue, stage 1, stage 2 and the report; every stage reads and writes the state in analyzable_items](../img/analysis-pipeline-shape.png)

Stages do not hand items to each other: each reads the items in one state from `analyzable_items` and writes the next state.

| Step | Input | Does | Output |
|---|---|---|---|
| **Enqueue** | source tables | Adds a row to `analyzable_items` for every item not in it yet. Applies the rules (bot author, deleted, too short, stale, duplicate retweet, unwatched subreddit) and records those items as `skipped` with the reason. News is enqueued only once `text_status` is not `pending` (collect/news_text). | one row per item, state `pending_1` |
| **Stage 1** | title + the first 600 characters, 25 items per call, a post with its new comments | Cheap model: relevant or not, score 1–10, desks (scopes), a short reason | `pending_2` or `rejected_1` |
| **Stage 2** | one item with its full text (news: the fetched article) | Stronger model: a 2–3 sentence summary, an importance score 1–10, the desks confirmed | `ready` or `rejected_2` |
| **Report** | the `ready` items published in the day's window | Groups items about the same development, orders them, writes the report, validates every link | a row in `digests`; the items become `reported` |

## Item state

![The states of one item: pending_1, pending_2, ready, reported, and the ways out: skipped, rejected_1, rejected_2, failed](../img/analysis-pipeline-states.png)

Rejected items keep their label and reason, so a better prompt can re-judge them. A `failed` item stays visible with its `last_error`, and stays failed until reset by hand (SQL in [analyze/README.md](../../analyze/README.md)). Nothing is dropped silently.

`analyzable_items` is a table: one row per item that analysis knows about, and where that item is. The columns:

- **Which item:** `kind` and the same exclusive arc the other tables use (`news_article_id`, `reddit_post_id`, `reddit_comment_id`, `tweet_id`, `chan_post_id`, `forum_comment_id`), unique per item.
- **State:** one of the states in the picture above, with `skip_reason` for the ones set aside by the rules.
- **Stage 1 output:** `relevant`, `score_1`, `scopes text[]`, `reason_1`, `model_1`, `prompt_1`.
- **Stage 2 output:** `summary`, `importance`, `reason_2`, `model_2`, `prompt_2`, `text_chars` (how much text the model saw).
- **Report:** `report_id` (the `digests` row).
- **Work bookkeeping:** `attempts`, `last_error`, `lease_owner`, `lease_expires_at`, `enqueued_at`, `updated_at`.

**The table holds identity and state, not the item's text.** The text stays in the source tables and is read by joining on `kind` and the item's id when a batch is claimed. Copying it would double the storage (about 130,000 items a day), would go stale (the text service replaces news bodies, Reddit posts are edited), and would put every collector's data in two places to keep in step. The one thing a copy would give is a record of exactly what the model saw; `text_chars` and the model and prompt versions cover most of that. Revisit if it is ever needed, perhaps for items that pass stage 1 only.

`item_labels` is replaced by the stage 1 columns. It stays in the schema and is not written to.

## Concurrency

![Two workers and a crash: a lease, a refused write, and the five rules](../img/analysis-pipeline-workers.png)

The rules are in the picture. Some other stuff:

1. **No session locks.** The server connects through PgBouncer in transaction mode, where session-level locks do not work, and a lock cannot be held across an LLM call. Leases are rows.
2. **One bad answer costs one call.** Stage 1 and stage 2 ask the model once per attempt (`ANALYSIS_ANSWER_TRIES`, default 1). Set it to 3 to retry a bad answer inside the call as well: a bad item then costs up to 9 paid calls (3 in the call, 3 attempts).
3. **Stages 1 and 2 are per item**, so several workers of each can run at once, in one process or several. A deploy always briefly runs two containers, so this is designed in.
4. **The report is one job behind one lease**, named `report`.

## Workers

- Stage 1 and stage 2 workers are generic: each loop picks the most valuable kind that has something waiting (news, tweets, Reddit posts, forum comments, 4chan posts, then Reddit comments: `PIPELINE.kindPriority`), claims a batch of that kind, and works it. The order is by value, not by backlog size: Reddit comments are 93% of the volume and 0.6% of the yield, and taking the biggest backlog first starved news and tweets. This balances them without a process per source.
- Items are claimed **newest first** in a backlog, so the report stays fresh.
- Cost is recorded per LLM call in a ledger table, and the daily cap is its sum for the day. A worker checks it before claiming.

## The report

![The daily report: split by desk, a map call per desk, a reduce call, a link check, and one transaction that stores the digest and marks the items reported](../img/analysis-pipeline-report.png)

- **When.** The reading pages use days that run 06:00 → 06:00 UTC (`api/contract.ts`); a day's report runs after 06:00 UTC. It waits up to two hours for items of that day still in stage 1 or 2, so it is not made from the first items that happen to be `ready`.
- **Which items.** The `ready` items published in the day's window. They are marked `reported` in the same transaction that stores the report; `ready` items of other days wait for their own day's report.
- **Desks.** An item is listed once, under the biggest of its desks that day; "other" when it has none.
- **Stored** in `digests` (`content jsonb`, validated with zod before insert). `digests.run_id` points at a `runs` row for the report job (cost, counts).

## The weekly report

![The weekly report: the 7 daily reports are grouped into storylines, given facts, summarized, cited and stored in weekly_digests](../img/analysis-pipeline-weekly.png)

It is made from the daily reports, not from items: a storyline refers to daily points, and those refer to items. Seven daily reports are about 1,100 points, so a weekly report costs one or two calls and a few cents; going back to the items of a week would repeat the daily grouping.

- **Week.** The seven days that end with Friday's daily report.
- **Group.** Per desk, the model groups the points of the seven days into storylines. A big desk is grouped by headline first.
- **Facts.** Severity (the highest importance among the items behind a storyline), the countries it is about and the mix of sources are counted in code, not written by the model.
- **Cite.** The top storylines and the week in brief are written with a source for each sentence. The model matches sentences to sources; the code only checks that each source was offered for that storyline.
- **Topic weeklies.** The same job for one topic (`ai`): only the daily points with an item tagged with the topic, filed under the topic's own subcategories, with key themes and a bottom line. A watchlist and emerging patterns were left out on purpose: they invite speculation.

Code: `analyze/steps/weekly.ts`. How to run it by hand: [analyze/README.md](../../analyze/README.md).

## Defaults

All in `PIPELINE` in `analyze/config.ts`, first guesses to be replaced by measurements.

- Stage 1 passes at score ≥ 5; stage 2 at importance ≥ 6; stage 2 sends one item per call, with up to 6,000 characters of text.
- A post's comments do not always travel in one stage 1 call: batches are claimed by kind, and a comment whose post is not in the batch gets the post's title as context.
- Stage 1 and 2 count a model that skips an item as a bad answer for that item.

## Open questions

1. **Thresholds.** Whether 5 and 6 are right. Pick from a measured sample of real items, not by guess.
2. **Stage 2 models and batch size.** One item per call, or about 5? Which model?
3. **Backlog order.** Newest first today.
4. **A `failed` item.** Stays `failed` until someone resets it, or retries after a day.
5. **Report size.** How many items at most go into one report call, and what the desk sections do when a desk has hundreds.
6. **Items of several desks.** Listed in each desk's section, or once in the first.
7. **Late news.** Whether a report may be re-generated for a day (a second `digests` row for the same date).

## Needs

- `OPENROUTER_API_KEY` in `.env`.
