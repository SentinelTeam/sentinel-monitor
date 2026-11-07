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

- **A random 1 to 2% pass-through** of what the filter would drop, sent to stage 1 anyway: the only live measure of what we lose, and the way to see drift. (The rules already built use 1 in 50.)
- **Pass anything unfamiliar**: only drop what the filter is confident about.
- **Count severity**: set the threshold also from recall on high-importance items, not one number.
- **The label is stage 1's verdict**: what is measured is fidelity to stage 1, not correctness. Threats stage 1 missed leave no trace.

## Keeping the model up to date (planned 2026-10-29; nothing of this is built)

**Why a model goes stale: three different reasons, three different responses.**

| What changes | Evidence | Response |
| --- | --- | --- |
| **The labeller** (stage 1's model or prompt) | Over the same 14 days `gpt-5.6-luna` passed 0.33% of the comments that reach stage 1 and `deepseek-v4-flash` (since 2026-10-27) 0.054%, about six times fewer (whole stream: 0.228% against 0.037%). Part may be the mix of the recent days, so it is to be verified | `model_1` and `prompt_1` are stored on every row: **retrain when either changes**. Until then keep the old filter at a more cautious cut-off |
| **The content** (new events, new subreddits) | Part 3 of the Sentinel series: F1 fell from 0.83 to 0.55 on communities the model had not seen | scheduled retraining; a **new source starts unfiltered** until it has labels and an audit |
| **Our own rules** (the 100-character and 24-hour rules) | they decide which comments reach a filter at all | train and evaluate on the stream that is left after them (`custos-export-training.ts` does) |

**The trap: the filter hides its own mistakes.** A comment the filter drops never gets a stage 1 label, so retraining on "what went to stage 1" teaches it only about what it let through, and its idea of the whole stream drifts. Three guards: (1) **freeze a base set**: the export of 2026-10-29 (`training-comments-30d.jsonl`, with its train / val / test / test_new_subreddit split, made before any filter is on) is the unfiltered snapshot every retrain starts from; (2) keep the **random pass-through** and weight those rows by how rarely they were sampled: it is the one unbiased window on the dropped tail; (3) set the threshold on **recent** data, labelled by the labeller we have now.

**What to record.** A table with each comment's score, the model version, the decision and whether it was an audit pass-through. Without it nothing above can be measured later.

**What to watch** (weekly, on Settings → Analysis → Usage): the drop rate, overall and per subreddit; the miss rate on the audit sample; the score distribution against last week's.

**A caution on the audit's size.** About 2% of roughly 150,000 comments dropped a day is 3,000 comments, and about 0.05 to 0.1% of the dropped tail passes stage 1: 1 to 3 positives a day, too few for a tight miss rate (an estimate). So **the first month should audit more, about 5% (proposed, not decided)**, then fewer.

**When to retrain.** Monthly by default (a run is a few dollars on Modal), and also: after any change of stage 1's model or prompt; when the audit miss rate is over a limit; when the drop rate drifts by several points; when a source is added.

**How a version goes live.** Export, train, evaluate against the current model on the latest audit sample and the frozen test set, **promote only if recall at the target is as good and the drop rate no worse**, shadow it for a day or two, then switch. The previous version stays on the Modal volume, so a rollback is changing one pointer. If Modal or the model fails, comments go on to stage 1 (fail open).

**A gold set.** 500 to 1,000 comments labelled by a person or a strong model, to measure whether stage 1 itself is right. It is the only way to notice that a labeller has become too strict (as DeepSeek may have). It is also the set planned for release with the model.

**Online learning of the model was considered and is not planned for now.** The labels are biased (a dropped comment gets none, only the audit sample does: a bandit problem), there are few positives to learn from (about 150 a day with DeepSeek, 1 to 3 a day in the dropped tail), the labeller changes in steps and not gradually (luna to DeepSeek was overnight), there is no gate before an update goes live, and it needs an always-on stateful service. The real need, reacting in days to new vocabulary, has cheaper answers: only drop what the filter is confident about, a **small fast layer** (a word-based model retrained daily or weekly on the last 7 to 14 days, on the CPU) combined with the big model's score, and a watchlist of terms from recent high-importance items. **To decide the cadence, measure the decay:** train on days 1 to 10 of the export and test on days 11 to 14, 15 to 18 and so on; if recall at a fixed threshold barely drops, monthly is plenty.

## The training data (2026-10-29)

`analyze/experiments/custos-export-training.ts` writes `training-comments-30d.jsonl` (237 MB, in `analyze/experiments/data/`, git-ignored): 196,556 comments standing for 6.57 million that reached stage 1 in 30 days. Every comment that passed stage 1 (44,416) is in; the rejected ones are a 1-in-43 sample, so each row carries a `weight` (1 or about 43) and **figures must be weighted** (the file is 23% passes, the real stream under 1%). It leaves out what the short-comment rule would skip, and carries a ready split (train, val, test, and `test_new_subreddit`: 79 subreddits the model never sees), with no text shared between train and the rest.

**What was found in it**
- **The labels are not one regime.** On 8 and 9 October a comment needed a lower score to pass: pass rates of 4.0% and 3.1%, against a steady 0.2 to 0.4% a day from 10 October. Those two days hold 27,451 of the 44,416 passes, so training leaves out everything collected before 10 October. Recomputing a verdict from today's post state was tried and is wrong (a post's state when its comment was judged is not what it is now; it invented 3,313 passes): the stored verdict is used as it was made.
- **The labeller changed.** `gpt-5.6-luna` judged comments until 25 October and `deepseek-v4-flash` since 28 October at 02:20 UTC (nothing was judged on 26 and 27 October: the outage). Over the same weeks luna passed about 0.3% and DeepSeek 0.065%, with a similar "relevant" rate (6.7% against 5.2%): DeepSeek scores relevant comments lower, so fewer reach 8. DeepSeek has only about 386,000 comments judged and about 180 passes in the test split. Train and val are luna's labels; the test is DeepSeek's. **Relabelling the export with DeepSeek (about $7) was offered and declined**: the filter is trained on luna's verdicts.
- **76% of the passes are borderline** (score 5 or 6), passing only because their post passed stage 1, and 62% of the rejected sit under rejected posts: the post's verdict is the strongest input, so the training text carries it ("[POST rejected] ...", `custos/data/prep_sentinel.py`).
- **DeepSeek is slower**: it judged about 190,000 comments a day (28 and 29 October) against 430,000 to 530,000 on luna, while about 600,000 arrive a day; the queue is back to about 530,000 and only about a third of eligible comments are judged before they age out. Not investigated (more `ANALYSIS_STAGE1_WORKERS` is a cheap lever, at a higher daily cost).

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

## The model live in front of stage 1 (built 2026-11-06, OFF until `COMMENT_FILTER=on`)

**Decision:** the Custos model (sentinel_v2) goes in front of stage 1 for Reddit comments, with cut 0.01. **Evidence:** the shadow sample (712,553 comments) shows a cut of 0.01 drops 67.2% and keeps 99.7% of what passes stage 1; and all 1,604 comments stage 2 approved between 9 Oct and 6 Nov were scored afterwards (`analyze/experiments/filter-score-positives.ts`): the lowest is 0.065, so none is lost at 0.01, 0.0171 or 0.02 (one of importance 8 or more would be lost at 0.1). The most that can be lost, with 95% confidence, falls from about 26% (10 cases) to about 0.19%.
**Batched, not per claim.** A first version scored inside stage 1, 25 comments per request. The endpoint scales its GPU down after 20 s idle, so requests every few seconds keep it on all day (about $19/day on an L4 at $0.80/h against savings of $5.5–7.5). Now, like the shadow mode, a worker scores the waiting comments in requests of 500 every 15 minutes (the GPU is on minutes a day), and stage 1 only waits for the score.
**How:** `analyze/steps/filter-live.ts`, run by the `filter-shadow` worker when `COMMENT_FILTER=on` (it then scores waiting comments, not judged ones). It takes comments in `pending_1`, newer than the age limit, whose post is in a judged state (the model reads the post's verdict, as in training), newest first, with no score yet; saves all scores in `filter_scores`; and skips with reason `filter-low` those below the cut that no worker holds, except every `COMMENT_FILTER_AUDIT_EVERY`-th (default 20, by queue id), left for stage 1. **The gate:** `claim` and `nextKind` (`analyze/lib/queue.ts`) do not give stage 1 a Reddit comment that has no score and was enqueued less than `COMMENT_FILTER_HOLD_MINUTES` (120) ago. After that it is asked unfiltered: fail open, at the price of a two-hour delay when the worker or Modal is down. Comments whose post has no verdict wait out the same two hours. A daily cap (`COMMENT_FILTER_PER_DAY`, 800,000) guards the bill. **Undo:** `COMMENT_FILTER=off` in both `.env`s, and `UPDATE analyzable_items SET state = 'pending_1', skip_reason = NULL WHERE skip_reason = 'filter-low'`.
**Measuring the loss:** the audited comments are those with a score below the cut in `filter_scores` and `id % 20 = 0`; their stage 1 verdicts say what the filter would have lost. **Limits:** the label is stage 1's verdict, so this measures fidelity to stage 1, not correctness; the 1,604 positives were scored with their post's *current* state, which matches live use only when the post was judged first; comments are now read by stage 1 up to one cadence later (the report is daily); the `watch` check of the shadow worker does not know the live mode; the gate's cost grows with the unscored tail.
