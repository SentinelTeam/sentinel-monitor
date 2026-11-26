# collect/reddit

Collects posts and comments from the subreddits in `reddit_subreddits`, as fresh as the API budget allows. It is a long-running process: all scheduling state lives in the database, so a restart picks up where it stopped.

## How it works

![The queue, the workers and the key pool: a worker claims a due subreddit, every request goes through the key that can send it soonest, rows are written, the job is rescheduled](../../docs/img/reddit-collector-machine.png)

- **`reddit_subreddits` is the queue.** Each subreddit carries two jobs, posts and comments, each with its own due time and interval.
- **Workers outnumber keys on purpose.** Most of a job is database work, not Reddit requests, so with more workers some write rows while others wait on Reddit and the keys stay busy. The rate limit is enforced per key, so adding workers can never exceed it.
- **Rate limiting reads Reddit's headers.** Each key spaces its requests evenly over what is left of its window (`X-Ratelimit-Remaining`, `-Reset`). On a 429 the key waits until the reset.
- **A key that fails to log in** is set aside for 15 minutes and the others carry on.

## One job

![A posts job and a comments job, step by step: find the newest item we have, page back to it, insert, adapt the interval, reschedule](../../docs/img/reddit-collector-job.png)

The first poll of a subreddit reads one page as a baseline and leaves the interval alone: it says nothing about the subreddit's pace. To read further back, see [Backfill](#backfill-posts).

## Rhythm and failure

![The interval range of each tier, an example of an interval adapting, and what happens on each kind of failure](../../docs/img/reddit-collector-rhythm.png)

The interval of a job adapts to how much it finds. The target is 37 new items per poll (the middle of 25 to 50). The interval moves by at most ×2 per poll and stays inside its tier's range. A poll that hits the 5-page limit is behind, and halves the interval.

## Reddit's limits

| Limit | Consequence |
|---|---|
| The official OAuth API allows **100 requests a minute per OAuth client**, averaged over 10 minutes, and reports usage in its `X-Ratelimit-*` headers | A key is about 6,000 requests an hour. The scheduler spends that budget; it never guesses |
| A listing returns at most **100 items per request**, and paging stops around **1,000 items** | No deep history: we see what is posted after we start watching a subreddit, plus roughly its last 1,000 items |
| Script-app login (password grant), token valid 1 hour | One token per key, renewed before it expires |
| Reddit's **Responsible Builder Policy**: no circumventing limits, no multiple accounts for the same use case | Read it before adding a second key: pooling keys to raise the limit puts every key in the pool at risk |

An average subreddit costs about 2 requests per poll (posts plus comments). At the tier intervals above, one key covers roughly 4,000 to 5,000 subreddits; this is an estimate, not a measurement.

## Running it

Keys go in `.env` as `REDDIT_1_*`, `REDDIT_2_*` and so on (see `.env.example`).

```bash
pnpm collect:reddit:check                 # tests every key with one read
pnpm collect:reddit:seed                  # loads the starting subreddit list (add -- --dry-run to only count)
pnpm collect:reddit                       # the collector: 6 workers until stopped
pnpm collect:reddit -- --workers 12       # more workers
pnpm collect:reddit -- --minutes 5        # stop after 5 minutes
```

It writes to `reddit_subreddits`, `reddit_posts`, `reddit_comments` and the two snapshot tables (score and comment counts over time).

## Files

```
collect/reddit/
  client.ts          one key: OAuth token, requests, rate limiting from Reddit's headers
  pool.ts            the key pool: picks the key that can send soonest, sets aside keys that cannot log in
  scheduler.ts       claim a job (lease), reschedule, failures, adaptive intervals
  listing.ts         Reddit's JSON types and how they become rows
  store.ts           idempotent writes: posts and snapshots, comments and snapshots
  jobs/posts.ts      the posts job
  jobs/comments.ts   the comments job; fetches a comment's post first when we never stored it
  main.ts            pnpm collect:reddit
  check.ts           pnpm collect:reddit:check
  seed.ts, seed/     pnpm collect:reddit:seed, and the list it loads
  sample.ts          pnpm collect:reddit:sample: marks candidate subreddits as `sampled` (posts only, about once a day)
  backfill.ts, backfill-main.ts   pnpm collect:reddit:backfill
```

## Backfill (posts)

The live collector's first poll of a subreddit reads one page (100 posts), so a subreddit we started watching late has thin older days. `pnpm collect:reddit:backfill` does the deep read: it pages `/r/<sub>/new` with `after` cursors, 100 per page, until a post older than the cutoff or 10 pages (Reddit allows about 1,000 items per listing).

```bash
pnpm collect:reddit:backfill -- --subs claudeai,delhi,ebola --days 7   # a trial on a few subreddits
pnpm collect:reddit:backfill -- --days 7                               # every active subreddit, tier 0 first
pnpm collect:reddit:backfill -- --until <YYYY-MM-DD> --rpm 40          # to a date, at 40 requests a minute
pnpm collect:reddit:backfill -- --days 7 --resume                      # continue an unfinished run
```

**Stopping and resuming.** Ctrl-C once stops cleanly: the subreddits in flight finish, nothing is lost, and the progress is kept in `.reddit-backfill-state.json` (git-ignored). `--resume` then skips the subreddits already done and sends no request for them. Ctrl-C twice quits at once; the posts of the subreddits that were in flight are then not saved (their pages are read before they are stored), and they are done again next time. A subreddit that failed is not recorded as done, so a resumed run tries it again. The progress file is for one cutoff date: a run with a different `--days` or `--until` starts again. When a run finishes with nothing failed, the file is removed.

- **Posts only.** Comments cannot be backfilled this way (their listing has the same ceiling, and a busy subreddit's 1,000 comments are hours, not days).
- **It shares the Reddit keys with the live collector,** so the backfill has its own limit (`--rpm`, default 60) across all its workers.
- **It writes with the live collector's own functions** (`savePosts`: the post, and a snapshot), so rows are identical and a second run adds nothing. It never changes a subreddit's polling interval or failure counters.
- **A subreddit that hits the ceiling** before the cutoff is listed at the end ("hit the 1,000 cap"): its older posts cannot be reached. Reddit's own ceiling ends with a slightly short last page (995 items seen), which counts as a cut, not as the end of the subreddit.
- A private or banned subreddit (403, 404) is counted as "private or gone", not as a failure. Other errors are listed: run again with `--subs`.
