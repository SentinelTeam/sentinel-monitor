# Reddit collector: plan

**Status:** decided 2026-10-03; phase 1 built and tested 2026-10-04 (ran on a laptop; runs on the server once deployed). Diagram: [reddit-collector.html](reddit-collector.html) (open in a browser)

## Goal

Collect posts and comments from a large and growing set of subreddits, as fresh as the API budget allows. Everything is automated: finding subreddits, ranking them, polling them, and refreshing scores. A restart loses nothing.

## Constraints

| Constraint | Consequence |
|---|---|
| Official OAuth API: **100 requests/min per OAuth client**, averaged over 10 min. Reddit reports usage in `X-Ratelimit-Remaining` / `-Used` / `-Reset` headers | The budget is about **6,000 requests/hour per key**. The scheduler spends it; it never guesses |
| A listing returns at most **100 items per request**, and paging stops around **1,000 items** | No deep backfill. We only see what is posted after we start watching a subreddit, plus roughly its last 1,000 items |
| Reddit's **Responsible Builder Policy**: no circumventing limits; no multiple accounts for the same use case | Pooling keys to raise the limit is a ban risk for every key in the pool. See [Decision 1](#decision-1-keys) |
| Script-app auth (password grant), token valid 1 h | One token per key, renewed before it expires |

## What the collector does

Six kinds of work. Each one is a **job** in a single queue.

| # | Job | Endpoint | Cost | Purpose |
|---|---|---|---|---|
| 1 | Poll posts | `/r/{sub}/new?limit=100`, more pages until the last post we have | 1 request, more for busy subs | New posts → `reddit_posts`, plus a snapshot |
| 2 | Poll comments | `/r/{sub}/comments?limit=100`, more pages until the last comment we have | 1 request, more for busy subs | New comments → `reddit_comments`, with `parent_id` |
| 3 | Fetch missing posts | `/api/info?id=t3_a,t3_b,…` (100 ids per request) | 1 request per 100 | A new comment can belong to a post we never saw. Store that post first |
| 4 | Refresh scores | `/api/info?id=…` (100 posts per request) for posts under 72 h old | 1 request per 100 posts | Score and comment count over time → `reddit_post_snapshots` |
| 5 | Refresh subreddit info | `/r/{sub}/about` | 1 request per sub per day | Subscribers, activity, NSFW, private/banned status → registry and tiering |
| 6 | Discover subreddits | `/subreddits/search`, `/subreddits/popular`, `/subreddits/new`, links in the sidebars of subreddits we watch | Whatever budget is left | New candidate subreddits |

Classifying candidates (is this a country, AI or region subreddit, and is it relevant?) uses an LLM or a person, not Reddit's budget.

## Scheduling: adaptive and driven by the budget

- **Every subreddit has its own polling interval, and the interval adapts.** The target is 25 to 50 new items per poll. A busy subreddit gets polled more often and a quiet one less, so few requests come back empty or overflowing.
- **Tiers set the bounds on that interval.** These are starting values, to be tuned:

  | Tier | Meaning | Interval range |
  |---|---|---|
  | 0 | Critical, near real time | 2–10 min |
  | 1 | Core watch list | 10–60 min |
  | 2 | Wide coverage | 1–6 h |
  | 3 | Long tail | 6–24 h |

- **`reddit_subreddits` is the queue.** Each subreddit carries two jobs, posts and comments, each with its own due time and interval.
- **Workers are interchangeable and own no key.** A worker claims the most urgent due job (lowest tier first, then the longest overdue) by setting a 5-minute lease (`posts_claimed_until` / `comments_claimed_until`). It runs the job, writes rows, then reschedules (next due time = now + interval, lease cleared). If a worker crashes, its lease expires and another worker takes the job. Two workers racing for the same job is resolved by a conditional `UPDATE`: only one claim succeeds.
- **Keys are a shared pool.** Every request goes to the key with the shortest queue, then the soonest next slot. A key that fails to log in is set aside for 15 minutes and the others carry on, so collection slows down instead of stopping.
- **Workers outnumber keys on purpose.** Most of a job is database work, not Reddit requests. With more workers, some are writing rows while others wait on Reddit, so the keys stay busy. The rate limit is enforced per key, so adding workers can never exceed it.
- **Priority:** posts and comments by tier first. Score refresh, subreddit info and discovery come later and will take what the core jobs leave.
- **This is a long-running process**, unlike the news collector, which runs once and exits. Spending a per-minute budget evenly needs a process that is always on. All scheduling state lives in the database, so a restart picks up where it stopped.
- **Rate limiting reads Reddit's headers.** Each key spaces its requests evenly over what is left of its window, from `X-Ratelimit-Remaining` and `-Reset` (Reddit reports 1,000 per 10 minutes). On a 429 the key waits until the reset.
- **Adapting the interval:** target 37 new items per poll. The interval moves by at most ×2 per poll and stays inside its tier's range. A poll that hits the 5-page limit halves the interval. The first poll of a subreddit is a baseline and leaves the interval alone.

## Capacity with one key

That's 6,000 requests/hour. Reserve about 10% for score refresh, 2% for subreddit info and 10% for discovery, which leaves **about 4,700/hour for polling**. An average subreddit costs about 2 requests per poll (posts plus comments).

| Tier | Subreddits | Poll every | Requests/hour |
|---|---|---|---|
| 0 | 50 | 5 min | 1,200 |
| 1 | 300 | 30 min | 1,200 |
| 2 | 1,000 | 3 h | 667 |
| 3 | 3,000 | 12 h | 500 |
| **Total** | **4,350** | | **3,567**, leaving room inside 4,700 |

So **one key covers roughly 4,000 to 5,000 subreddits** at these freshness levels. A second key, used within the rules, would double either the number of subreddits or how fresh they are.

## Schema changes

- **New table `reddit_subreddits`**, the registry, which also holds scheduling state:
  - who: `name` (unique, lowercase), `tier`, `scopes text[]` (`ai`, `country:IN`, `region`, `city`), `status` (`candidate` / `active` / `paused` / `private` / `banned`), `subscribers`, `active_users`, `over18`, `lang`, `discovered_via`, `discovered_at`, `about_refreshed_at`
  - schedule: `posts_interval_seconds`, `next_posts_at`, `posts_claimed_until` (lease), the same three for comments, `consecutive_errors`, `last_error`
- **`reddit_posts.subreddit`** (text) becomes `subreddit_id`, a foreign key to the registry.
- **`reddit_comments.parent_external_id`** is added back. It now has a writer, because the comments listing includes `parent_id`.
- **`reddit_post_snapshots.upvote_ratio`** is added, since `/api/info` returns it for free.
- Per our rule, no other columns get added until something writes them.

## Seed list

The starting registry comes from the old reddit repo's files: 15 AI subreddits, about 60 country subreddits, about 115 city subreddits and 12 region subreddits, plus `docs/COUNTRY_SUBREDDITS.md`. The old repo's *database* holds a much larger list that was classified by an LLM (the old docs talk of 5,000 to 10,000 subreddits). If we can export it, that's a large head start. See [Decision 3](#decision-3-seed).

## Files

```
collect/reddit/
  client.ts        OAuth token, requests, rate limiting from headers (one per key)
  pool.ts          key pool: picks the least busy key, sets aside keys that can't log in
  scheduler.ts     claim (lease), reschedule, failures, adaptive intervals
  listing.ts       Reddit JSON types and how they become rows
  store.ts         idempotent writes: posts + snapshots, comments + snapshots
  jobs/
    posts.ts       job 1                                    (built)
    comments.ts    job 2, with job 3 for missing posts      (built)
    refresh.ts     job 4                                    (next)
    about.ts       job 5                                    (later)
    discover.ts    job 6                                    (later)
  seed.ts          loads the starting subreddit list into the registry
  check.ts         `pnpm collect:reddit:check`: tests every key with one read
  main.ts          `pnpm collect:reddit`: N workers until stopped (--workers, --minutes)
```

## Phases

1. **Registry, seed, posts and comments polling** with adaptive intervals. **Done (2026-10-04).** Score refresh (job 4) is next.
2. **Subreddit info refresh**, and fewer database round trips per job (the current limit on throughput, about 116 of 200 requests a minute).
3. **Discovery**, with candidates classified by an LLM or approved by a person.
4. **More capacity:** a second key within the rules, or a higher limit agreed with Reddit.

## Decisions needed

### Decision 1: keys. **Decided (2026-10-03): two keys now, N-key design.**
- Both keys run from the start, which gives about **12,000 requests/hour**: roughly 8,000 to 10,000 subreddits at the tier intervals above, or the same subreddits at about twice the freshness.
- **Known risk, accepted:** pooling keys goes against Reddit's Responsible Builder Policy ("no circumventing limits; no multiple accounts for the same use case"). A suspension could hit both keys.
- **Mitigation: a shared key pool** (changed 2026-10-04 from sharding by key). No key owns a subreddit, so if a key stops working the pool sets it aside and the remaining keys take every job. Collection slows down instead of stopping, and there's nothing to reassign.
- Revisit if Reddit grants a higher limit or a commercial agreement.

### Decision 2: process model. **Decided (2026-10-03): long-running scheduler.**
`pnpm collect:reddit` runs until it is stopped. In production it is a container set to restart always. All state lives in the database, so a restart picks up where it left off.

### Decision 3: seed. **Decided (2026-10-03): old repo files plus the old database's subreddit table.**
- The export holds **272,310 subreddits**, but only **1,166 were classified** by the old tool (its tier 0 and 1, with a type: AI 492, country 186, city 110, cyber 97, region 41, health 41, …). The rest was bulk-collected from Reddit's "new subreddits" listing and a Pushshift dump.
- **Activated:** the 1,146 of those that have a type, at tier 0 (8) and tier 1. The 20 tier-1 rows without a type stay candidates, since no desk would see them. Their type becomes the scope (`ai_focus` → `ai`, `country` → `country:XX`, others keep their name).
- **Candidates:** the other ~271,000, kept so discovery never pays to find them again. The roughly 6,350 SFW subreddits with 100k+ subscribers are the first ones phase 3 classification should look at. Most are general interest (r/aww, r/jokes), so size alone is not a reason to poll.
- The old `is_active` flag meant "monitored by the old tool", not "the subreddit exists", so the import ignores it.
- The old table is exported **once** to `collect/reddit/seed/legacy-subreddits.csv` and committed. `seed.ts` reads the file, so the repo never needs credentials for the old database. Exported by hand with `psql \copy` (command in `collect/reddit/seed/README.md`).

### Decision 4: tiers. **Decided (2026-10-03): start with the ranges in the table above.**
Tune them later from real numbers: how many polls come back empty, and how many hit the page limit. Tier 0 membership comes from the legacy import (its tier 0) plus anything promoted by hand.
