# A filter in front of stage 1, for Reddit comments

**Written 2026-10-29. Nothing is built in the pipeline: this records what was measured, what is a guess, and the plan.** The export script that made the data is [analyze/experiments/custos-export-comments.ts](../../analyze/experiments/custos-export-comments.ts).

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

### The idea to test (a hypothesis, not a result)

A model that scores a comment **with its post's verdict as an input** could keep 99% recall and still drop close to that 74%: the post's verdict removes most of the volume, and the comment's own text finds the 6.5% that matter in spite of a rejected post. This has **not been measured**. It is the shape to aim for and the first thing to test.

Two things to watch: a post is judged on its title and the start of its text, so a comment under a rejected post can carry the evidence the post lacked (that is probably the 6.5%); and a post that has not been judged yet has no verdict, so a comment has to wait for its post or go through.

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

1. Merge the LoRA adapter (best checkpoint `checkpoint-2600`) and check it against the old test split.
2. Benchmark on Modal with the 20,052-comment export: items per second, cold start, cost per 100,000 items; and **the transfer test**: recall and drop rate against our stage 1 labels, in three input formats (post title + comment; post title + post body + comment; comment alone), with and without the post's verdict.
3. Compare with the two baselines above. Report the numbers before building anything in the pipeline.
4. If it holds: a step in the queue (a state before `pending_1`) that stores the score; shadow mode first (stage 1 judges everything, nothing is dropped), then drop. The text is built on the Modal side by the training code's own function from structured fields, so there is no copy of it in TypeScript.
5. The Modal call can be made from our TypeScript with Modal's JavaScript SDK (classes are still defined in Python). Not tested.

## Known numbers and limits

- **Cost of the rhythm**: a micro-batch every 15 minutes pays a cold start and the idle window each time (estimate: 2 to 3 GPU-hours, about $2 a day, before scoring). Hourly is a quarter of that and costs nothing in freshness, since the report is daily.
- **Labels in the sample**: 96.7% from `gpt-5.6-luna`, 3.3% from `deepseek-v4-flash` (stage 1 moved to DeepSeek on 2026-10-27), all `triage.v1`.
- **Data policy**: the export is item text with names in it, and is **never committed**. It is kept in this repository in `analyze/experiments/data/`, which git ignores (`.gitignore`), next to its manifest (`comments-14d.jsonl`, 2026-10-29, 20,052 comments, 14 days since 2026-10-15). The script refuses any path inside the repository that git does not ignore. Scores and predictions made from it go in the same folder; only the resulting numbers go into the docs. It is sent to Modal for scoring.
- **Savings**: if stage 1 is about $100 to $190 a week and comments most of it, dropping 60 to 75% would save roughly $60 to $140 a week. An estimate; the exact way is to record the kind with each spend row. The same filter makes the 1.5 million comment backlog, and new sources, cheap to screen.
