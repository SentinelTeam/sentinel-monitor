# collect/twitter

Collects the timelines of the Twitter/X accounts in `twitter_accounts` and stores every new tweet in `tweets`. It replaces the Go worker in `../nuno-sampere-twitter-public-tools/twitter-tools-public`, which polls every account every 30 minutes. Plan and diagrams: [docs/designs/twitter-collector.html](../../docs/designs/twitter-collector.html).

## Run it

```bash
pnpm collect:twitter:seed                 # once: load the legacy account list (safe to re-run)
pnpm collect:twitter                      # runs until stopped (Ctrl+C)
pnpm collect:twitter -- --minutes 4       # stop after 4 minutes (test runs)
pnpm collect:twitter:probe -- WhiteHouse  # print one page per account, write nothing
```

Needs `RAPIDAPI_KEY` (a RapidAPI key subscribed to twitter-api45) and `DATABASE_URL`.

## How it works

Same design as [collect/reddit](../reddit/): the registry is the queue.

- **`twitter_accounts` is the queue.** Each account has a tier, an interval and a next poll time. Workers claim the most urgent due account (lowest tier, then longest overdue) with a 5-minute lease, poll it, and reschedule it. A crashed worker's lease expires and another worker takes the account.
- **Polling:** `timeline.php?screenname=…` returns 20 tweets per page, newest first. The job pages back with `cursor` until it reaches `newest_tweet_id`, at most 5 pages. The first poll of an account reads one page as a baseline.
- **Intervals adapt** toward about 10 new tweets per poll: at most ×2 per step, inside the tier's range. Tier 0: 5–30 min, tier 1: 15 min–6 h, tier 2: 30 min–24 h. Hitting the 5-page limit halves the interval.
- **Tiers come from the legacy lists:** tier 0 = signal, whitehouse, osint; tier 1 = the topic lists (russia-ukraine-nato, biorisk, econ, cyber, …) plus forecasting and the small AI lists; tier 2 = everything else (ai-more-dakka, CA_Users, antigavin, ai-safety-xavi, nuno-following).
- **Quota:** the client sends at most one request every 600 ms, and slows down further to spread what is left of the plan's quota (`x-ratelimit-requests-*` headers) evenly until it resets.

## What gets stored

One row per timeline entry, keyed by the tweet id.

- **Retweets:** `author`, `body` and `url` are the original tweet's (its full text, not the 140-character `RT @x: …` copy). `external_id` and `published_at` are the retweet's, `retweeted_external_id` points at the original, and `timeline_username` is who retweeted it.
- **Text:** t.co links are replaced by the links they point to, and HTML entities are decoded.
- **Dropped:** tweets older than 7 days (they appear on the first poll of a quiet account), pinned tweets, and unavailable tweets the API returns without an id or text.
- `published_at` falls back to the time inside the tweet id when the API's `created_at` is missing.

## When an account fails

- The API answers **200 with an empty body** for an account that doesn't exist (renamed, suspended or deleted). Two empty answers in a row set `status = 'not_found'`, and the account is no longer polled. `user_id` is kept, so a renamed account can be found again later.
- Other errors back off: interval × 2^errors, at most a day. 429 and 5xx are retried inside the client.

To poll a `not_found` account again, for example after fixing its username:

```sql
UPDATE twitter_accounts SET status = 'active', next_poll_at = now(), consecutive_errors = 0 WHERE username = '...';
```

## Seed

[seed/legacy-accounts.csv.gz](seed/) is a one-time export of the old worker's `tweet_accounts` and `tweet_lists` (2,807 accounts, 27 lists). See [seed/README.md](seed/README.md).

## Not yet

- The old Go worker still runs on Nuño's host. Plan: compare tweets per account against `tweets0x001` for a week, then stop it.
- `analyze/items.ts` doesn't read `tweets` yet, so tweets are stored but not triaged.
- Engagement over time (likes, views), refreshing account info (renames, suspensions), and finding new accounts.
