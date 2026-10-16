# Analysis of 4chan posts

**Built 2026-10-16, off by default (`ANALYSIS_CHAN=on` turns it on). Never run against the real model: the prompts are untested.** The collector that fills `chan_posts` is [collect/chan](../../collect/chan/README.md).

## The model

A 4chan post is an item of its own, **as soon as the collector stores it**: the first post of a thread and every reply. There is no wait for the thread to end. A reply is judged **with its thread as context**, the way a Reddit comment is judged with its post's title.

| | first post of a thread | reply |
|---|---|---|
| kind in the queue | `chan_post`, column `chan_post_id` of `analyzable_items` | the same |
| key shown to the models | `x<id>` | `x<id>` |
| source | `4chan/<board>` | the same |
| title | the thread's subject (when it has one) | none |
| context a model sees | none needed | `ON THREAD` / the header: the thread's subject and the first 300 characters of its first post; `REPLYING TO`: the first 200 characters of the post it answers (the `>>12345` that opens most replies), unless that is the first post |
| passes stage 1 with | the usual score (5) | 5 when its thread's first post is in play (passed stage 1 and not rejected), 8 on its own |
| skipped by the rules | under 25 characters, a week old | the same; the `>>12345` link does not count toward the 25 |

Why this and not "the thread is the item": an interesting post does not have to wait for its thread to die (hours on a fast board, days on `/news/`), a thread that dies unarchived is not lost, and nothing new is needed in the report: a point can group a reply, a tweet and an article. Replies are 93% of Reddit's volume and 0.6% of its yield, so a reply needs a high score of its own; that rule is reused as it is.

## What is added to what exists

- **A paragraph per kind in the prompts.** A batch is of one kind, so stage 1 and stage 2 add [triage-chan.v1.md](../../analyze/prompts/triage-chan.v1.md) and [review-chan.v1.md](../../analyze/prompts/review-chan.v1.md) to the prompt of a 4chan batch and to no other. They say what 4chan is, that nothing is verified, that an anonymous claim with nothing behind it scores low, and that a summary says "an anonymous poster says". `analyzable_items.prompt_1` and `prompt_2` record both names (`triage.v1+triage-chan.v1`).
- **Migration `0008`.** `analyzable_items.chan_post_id` (foreign key, unique), and the "exactly one item" CHECK with five columns. Added without reading the millions of old rows (`NOT VALID`): see the header of the file.
- **Stage 1 and 2, enqueue, queue** ([items.ts](../../analyze/items.ts), [triage.ts](../../analyze/lib/triage.ts), [stage1.ts](../../analyze/steps/stage1.ts), [stage2.ts](../../analyze/steps/stage2.ts), [enqueue.ts](../../analyze/steps/enqueue.ts), [queue.ts](../../analyze/lib/queue.ts)). `chan_post` goes after Reddit posts and before Reddit comments in `PIPELINE.kindPriority`.
- **The report and the weekly** carry the kind: the daily report validates a 4chan item (source `4chan/g`, title the thread's subject, link to the post), the weekly counts them apart from Reddit (`chan`, absent in older weeklies), and the reader has a purple colour, the label "4chan post" and a "4chan" tag.

## Defaults chosen while building (decisions 3 to 5 of the design, to review)

1. **Thresholds:** Reddit's, unchanged (`stage1Pass` 5, `commentOwnScore` 8, `stage2Pass` 6).
2. **The first run:** when nothing of 4chan is queued yet, only posts collected in the last **6 hours** are queued (`PIPELINE.chan.firstRunLookbackHours`). What `chan_posts` holds from before is history: the live tier's first sweep stored whole threads, some weeks old, and the rules skip anything older than 7 days anyway, but a day of stored posts would be a one-off flood.
3. **In the report:** its own colour and tag, not counted as Reddit.

## Before turning it on

1. Migration `0008` applied, and the code with this design deployed everywhere (`analyze`, `api`, `report`): a 4chan item reaching a report that does not know the kind would break the daily report.
2. A dry run on the real model on a few dozen real posts, to read what stage 1 says about them (cents). The prompts have never been tried.
3. Set `ANALYSIS_CHAN=on` in the server's `.env`, and recreate `analyze` (`make deploy s=analyze`).
4. Watch for a day: `make status` (the queue by state), and the spend. Rough numbers: stage 1 is $0.00155 for a call of 25 items, so the ~41,000 posts a day on the seven boards are at most ~$2.5 to $5 a day at stage 1 before the rules drop the short ones (the chan README measures the volume); stage 2 depends on how much passes.
5. To turn it off: remove the line and recreate `analyze`. What is queued is still worked through; nothing new is queued.

## Not built

- **Monitoring** of threads that grow fast, or that match a rule: no alert exists.
- **The post a reply answers, when it is not in `chan_posts`** (a reply to a post from before we collected): no context line.
- **Recurring threads ("generals")** are judged like any other: each new post of a thread is an item.
- **A cap on the posts of one 4chan thread** that reach stage 2.
