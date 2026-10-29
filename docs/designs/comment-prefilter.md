# A filter in front of stage 1, for Reddit comments

**Written 2026-10-29. A rule with no model is built and ON by default (section "What is built"); the Custos model was tested and transfers only partly (section "The Custos test"); retraining it on our own labels is next.** The export script that made the data is [analyze/experiments/custos-export-comments.ts](../../analyze/experiments/custos-export-comments.ts).

## Why comments

Stage 1 judges every item once, and a batch is of one kind. In the last 14 days (items queued since 2026-10-15) it judged about **5.64 million Reddit comments and kept 12,473 of them (0.22%)**. Comments are about 89% of the items stage 1 reads and, since the cost per item is about the same, probably the largest part of its cost (an estimate: the spend is recorded by stage, not by kind). Of the 12,473 that passed stage 1, stage 2 rejected about 92% and kept about **960**.

## The finding: the post's verdict says most of it

A comment is judged under its post, and posts are judged before comments (`kindPriority` in `analyze/config.ts`). So when a comment reaches stage 1, its post usually has a verdict already. Measured on a weighted sample of 20,052 comments (3,044 that passed stage 1, 17,008 that did not):

| The comment's post... | Share of all comments | Share of those that passed stage 1 | Share of those finally kept | Pass rate |
| --- | --- | --- | --- | --- |
| was rejected at stage 1 | **73.9%** | 6.5% | 9.0% | 0.02% |
| passed stage 1 | 21.1% | 90.9% | 79.1% | 0.95% |
| was skipped, failed or not found | 4.9% | 2.7% | 12.0% | 0.12% |

So **skipping stage 1 for the comments under rejected posts would drop about 74% of the volume**, with no model. The price is recall: it loses 6.5% of the comments that pass stage 1 and 9% of the ones finally kept, so about 93.5% recall, below the 99% we chose.

### The idea, and what the tests said

The idea was that a model scoring a comment **with its post's verdict as an input** could keep 99% recall and still drop close to that 74%. Measured (below): about **58 to 61%** at 99% recall of the comments that pass stage 1 (against about 37% with the post's verdict and the comment's length, no model). So it was too optimistic, and the post's verdict does most of the work.

Two things to watch: a post is judged on its title and the start of its text, so a comment under a rejected post can carry the evidence the post lacked (that is probably the 6.5%); and a post that has no verdict yet has no say, so its comments go through (on the real backlog 21 of 1.72 million were in that case).

## The other baseline: length

Passed comments are longer (median 319 characters against 118). A length rule alone, on the same sample:

| Keep this much | Drop comments shorter than | Share of all comments dropped |
| --- | --- | --- |
| 99% of those that passed stage 1 | 38 characters | 9.7% |
| 95% of those that passed stage 1 | 69 | 28.3% |
| 99% of those finally kept (only 234 in the sample: wide margin) | 69 | 28.3% |

Any model has to beat both baselines to be worth running.

## The model: Custos

Jorge's own work, in `Sentinel-org/custos`: a ModernBERT-large fine-tuned (LoRA, merged) to reproduce gpt-5-mini's stage 1 flag on Reddit **posts**, which the old pipeline showed with their top 5 comments. On its own held-out set it dropped **59.4%** of calls at 99% recall of mini's flags (0.36% of flags missed; of what gpt-5 later confirmed, 0.44% missed, 2 of them severe). A frozen ModernBERT with a trained head dropped only 13.5% at the same recall, so the fine-tuning is what makes it work. Series: [offloading Sentinel, parts 0 to 3 and conclusions](https://jorgecambra.com/blog/offloading-sentinel-local-inference-conclusions), [Custos part 1](https://jorgecambra.com/blog/custos-part-1).

**It was trained for a different task**: posts, labels from mini, the old pipeline. Our stage 1 labels differ (broader criteria, comments judged one by one, now a different model), and comments were only context in the old data. So transfer is unknown. If it is weak, retrain on our own comment labels with the same training code.

## What is built: skip short comments under a rejected post (2026-10-29)

**The rule:** in stage 1, a Reddit comment shorter than **100 characters** (trimmed) whose post stage 1 **rejected** is not sent to a model: it ends `skipped` with the reason `post-rejected-short`, no label. A comment whose post passed, or has no verdict yet, or that is 100 characters or longer, is asked as before. If the rule's own query fails, every comment is asked (fail open).

**How much it should do**, on the 14-day export (weighted to 5.64 million comments): for the limit L,

| L (characters) | Comments dropped | Stage 1 passes lost | Finally-kept comments lost |
| --- | --- | --- | --- |
| 60 | 17.3% | 0.30% | 0 of 234 |
| **100 (chosen)** | **31.7%** | **0.66%** | **0 of 234** |
| 120 | 37.3% | 1.02% | 0 of 234 |
| 200 | 51.2% | 1.74% | 0 of 234 |
| 300 | 60.0% | 2.50% | 2 (0.85%) |

With 234 kept examples the plausible loss of kept comments is still up to about 1.3% (95%). On the real backlog (checked read-only 2026-10-29): of 1,722,203 pending comments the rule would skip **558,473 (32.4%)**.

**The audit:** every 50th comment (by `analyzable_items.id`) that the rule would skip is asked anyway. They can be told from the rest afterwards with the same rule (a comment under a `rejected_1` post, under 100 characters, `id % 50 = 0`), and their stage 1 verdicts say what the rule loses. **Check this after a week or two**, and raise or lower the limit.

**Where:** [analyze/lib/prefilter.ts](../../analyze/lib/prefilter.ts) (the rule), `skipClaimed` in [analyze/lib/queue.ts](../../analyze/lib/queue.ts), the call in [analyze/steps/stage1.ts](../../analyze/steps/stage1.ts), the settings in `PIPELINE.commentPrefilter` ([analyze/config.ts](../../analyze/config.ts)). It shows on Settings → Analysis → Rules ("Short comments skipped").

**Settings:** ON by default. `PREFILTER_COMMENTS=off` in `.env` turns it off (restart the `analyze` service); `PREFILTER_COMMENT_MAX_CHARS` (default 100) and `PREFILTER_AUDIT_EVERY` (default 50, 0: no audit) change it.

**Tested:** unit tests of the rule and integration tests of stage 1 on the local test database (short comment skipped and long one asked; every comment skipped makes no model call; post passed or no verdict: asked; the audit; switched off; the limit is the trimmed length). The whole suites pass (820 unit, 288 integration). **Not yet seen on the server.**

**Side effects:** skipped comments do not count as judged in the Usage tab, so its stage 1 pass rates for comments rise. Posts are judged first (`kindPriority`), which is what makes the post's verdict available.

**Not done:** the same rule for 4chan replies under a rejected thread opener (231,000 replies were rejected at stage 1 in a week); not measured yet.

## Old comments: a 24-hour limit (2026-10-29)

**Found:** 1.73 million comments were waiting for stage 1, and 1.39 million of them (80%) were published more than 24 hours before (853,000 more than 48 hours; the outage of 25 to 27 October made most of it). Stage 1 takes the newest first, so the old ones are never reached while new ones arrive. Two harms: **the daily report is held back every morning**, because `reportDue` waits until no item enqueued before the day's end is still pending in stage 1, up to `reportMaxWaitMinutes` (120): the 28 October digest was made at 08:09 UTC, two hours after the day ended; and a report takes every `ready` item whatever its date, so an old comment could one day appear in it as news.

**The rule:** a Reddit comment published more than **24 hours** before (`PIPELINE.commentMaxAgeHours`, `COMMENT_MAX_AGE_HOURS` in `.env`, 0: no limit) is skipped, with the reason `stale` when it is enqueued ([analyze/items.ts](../../analyze/items.ts) `ruleOut`) and `stale-comment` when stage 1 takes it ([analyze/steps/stage1.ts](../../analyze/steps/stage1.ts), before the rule above). 24 hours is the length of the report's own day. The other kinds keep the 7-day limit. A comment that waits more than a day for stage 1 would have missed its day's report anyway.

**The backlog:** `pnpm analyze:expire-comments` ([analyze/lib/expire.ts](../../analyze/lib/expire.ts)) is a dry run that only counts (1,385,107 on 2026-10-29); with `--apply` it skips them in chunks of 20,000, takes only comments still `pending_1` that no worker holds, and skips locked rows, so it is safe while `analyze` runs. On the server: `docker compose -f deploy/docker-compose.yml exec analyze pnpm -s analyze:expire-comments -- --apply`. To undo: `UPDATE analyzable_items SET state = 'pending_1', skip_reason = NULL WHERE skip_reason = 'stale-comment'`.

**Tested:** unit tests of the limit and of the enqueue rule; integration tests of stage 1 (an old comment is skipped whatever its post says, a recent one asked, none asked when all are old, off with 0) and of the cleanup (dry run, only old waiting comments, a leased one left alone, chunks, repeatable, undone by its reason). **Not yet seen on the server.** Expected: the daily report is made at about 06:00 UTC and no longer waits the full two hours.

## The Custos test (2026-10-29)

The verifier was merged and served on Modal (parity with its earlier scores: both drop 382 of 1,000 posts at the 99% threshold and differ on 2) and run on the 20,052-comment export in three input formats (343, 169 and 418 comments a second on the GPU; about 3.8 GPU-minutes in all). Compared with our stage 1 labels ([custos/reports/transfer_comments.md](https://github.com/jcl80/custos), aggregates only), share of **all** comments dropped at **99% recall of the comments that pass stage 1**:

| Method | Dropped |
| --- | --- |
| Comment length alone | 9.7% |
| Custos alone (best format) | 21.8% (10 to 22% across formats) |
| The post's verdict and a short comment, no model | 36.7% |
| **The post's verdict and Custos on the comment alone** | **61.0%** (59 to 64) |
| The same, held out by subreddit (cross-validated) | 58.4% (56 to 61) |

Custos alone ranks comments with an AUC of about 0.81: real signal, but it was trained on posts and mini's labels, so it is weak as a filter by itself. With the post's verdict it adds about 20 points to the no-model rule. The gate thresholds were chosen on the same sample (slightly optimistic); the cross-validated row agrees. Serving cost: about $0.07 per 100,000 comments on an L4, if it got one (the first run queued 10 minutes for an L4; the app now falls back to an A10 or an L40S).

**Next:** retrain on our own comment labels (the training code supports it; we have millions of labels, and the post's verdict can be an input), then a queue step in shadow mode; the no-model rule above stays in front of it.

## What was decided (2026-10-29)

- **Recall 99% is accepted for now**: a few items lost is worth the price reduction at this stage.
- **Comments first**, then other kinds. News stays unfiltered (49% of what reaches stage 2 is kept).
- **One general model**, the source written into its input, with **per-kind and per-source thresholds**; a **new source starts unfiltered** until it has enough labels and an audit.
- **Run on Modal** (serverless GPU, per-second billing, [L4 at $0.80/hr](https://modal.com/pricing)), not a rented droplet. The server (2 vCPU, 7.8 GB, no swap, no GPU) is too small to run it.
- **Fail open**: if the filter fails or times out, items go on to stage 1 as if it did not exist.

## Keeping it honest

- **A random 1 to 2% pass-through** of what the filter would drop, sent to stage 1 anyway: the only live measure of what we lose, and the way to see drift.
- **Retrain on a schedule** and compare with the old model on recent pass-through items before swapping. Stage 1's labels change when its model or prompt does (`model_1` and `prompt_1` are stored): train on consistent labels.
- **Pass anything unfamiliar**: only drop what the filter is confident about.
- **Count severity**: set the threshold also from recall on high-importance items, not one number.
- **The label is stage 1's verdict**: what is measured is fidelity to stage 1, not correctness. Threats stage 1 missed leave no trace.

## Plan

1. ~~Merge the adapter and check it~~ done 2026-10-29; ~~benchmark and transfer test on Modal~~ done (above).
2. **Retrain on our comment labels** (bigger export, about 150,000 comments, the post's verdict as an input or stacked), a short run on a rented or Modal GPU; then the same transfer test on a later week.
3. A step in the queue (a state before `pending_1`) that stores the score, in **shadow mode** first (stage 1 judges everything, nothing is dropped), then drop. The text is built on the Modal side by the training code's own function from structured fields, so there is no copy of it in TypeScript.
4. The Modal call can be made from our TypeScript with Modal's JavaScript SDK (classes are still defined in Python). Not tested.
5. Check the audit sample of the built rule after a week or two, and try the same rule on 4chan replies.

## Known numbers and limits

- **Cost of the rhythm**: a micro-batch every 15 minutes pays a cold start and the idle window each time (estimate: 2 to 3 GPU-hours, about $2 a day, before scoring). Hourly is a quarter of that and costs nothing in freshness, since the report is daily.
- **Labels in the sample**: 96.7% from `gpt-5.6-luna`, 3.3% from `deepseek-v4-flash` (stage 1 moved to DeepSeek on 2026-10-27), all `triage.v1`.
- **Data policy**: the export is item text with names in it, and is **never committed**. It is kept in this repository in `analyze/experiments/data/`, which git ignores (`.gitignore`), next to its manifest (`comments-14d.jsonl`, 2026-10-29, 20,052 comments, 14 days since 2026-10-15). The script refuses any path inside the repository that git does not ignore. Scores and predictions made from it go in the same folder; only the resulting numbers go into the docs. It is sent to Modal for scoring.
- **Savings**: if stage 1 is about $100 to $190 a week and comments most of it, dropping 60 to 75% would save roughly $60 to $140 a week. An estimate; the exact way is to record the kind with each spend row. The same filter makes the 1.5 million comment backlog, and new sources, cheap to screen.
