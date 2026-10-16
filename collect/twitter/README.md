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
- **Tiers come from the lists an account is in** (the rule is in [rules.ts](rules.ts), shared with the seed and the settings API): tier 0 = signal, whitehouse, osint; tier 1 = the topic lists (russia-ukraine-nato, biorisk, econ, cyber, …) plus forecasting and the small AI lists; tier 2 = everything else (ai-more-dakka, ca_users, antigavin, ai-safety-xavi, nuno-following). An account takes its highest tier, so editing its lists changes how often it is polled.
- **Quota:** the client sends at most one request every 600 ms, and slows down further to spread what is left of the plan's quota (`x-ratelimit-requests-*` headers) evenly until it resets.

## Which accounts it follows

Change them in **Settings → Twitter** of the reading pages, or through the API (`POST /twitter/accounts`, `PUT /twitter/lists/:name`, ...: [api/twitter.ts](../../api/twitter.ts)); changes need an administrator signed in (Settings → Users says who is one). A new account (`added_via = 'settings'`) is polled within minutes, starting at the interval of the tier its lists give it. An account whose lists change has its interval moved into the new tier's range, and an active one is polled sooner if the new interval is shorter. Pause stops the polling and keeps the tweets; an account with stored tweets cannot be removed (the tweets point at it), only paused. The seed below is only how the first 2,803 got in.

## What gets stored

One row per timeline entry, keyed by the tweet id.

- **Retweets:** `author`, `body` and `url` are the original tweet's (its full text, not the 140-character `RT @x: …` copy). `external_id` and `published_at` are the retweet's, `retweeted_external_id` points at the original, and `timeline_username` is who retweeted it.
- **Text:** t.co links are replaced by the links they point to, and HTML entities are decoded.
- **Dropped:** tweets older than 7 days (they appear on the first poll of a quiet account), pinned tweets, and unavailable tweets the API returns without an id or text.
- `published_at` falls back to the time inside the tweet id when the API's `created_at` is missing.

## When an account fails

- The API answers **200 with an empty body** for an account that doesn't exist (renamed, suspended or deleted). Two empty answers in a row set `status = 'not_found'`, and the account is no longer polled. `user_id` is kept, so a renamed account can be found again later.
- Other errors back off: interval × 2^errors, at most a day. 429 and 5xx are retried inside the client.

To poll a `not_found` account again (a person does it, nothing retries them), press "try again" on its row in Settings → Twitter, or in SQL, for example after fixing its username:

```sql
UPDATE twitter_accounts SET status = 'active', next_poll_at = now(), consecutive_errors = 0 WHERE username = '...';
```

## Seed

[seed/legacy-accounts.csv.gz](seed/) is a one-time export of the old worker's `tweet_accounts` and `tweet_lists` (2,807 accounts, 27 lists). See [seed/README.md](seed/README.md).

## Not yet

- The old Go worker still runs on Nuño's host, with its own key. Shutting it down is part of [docs/next-work.md](../../docs/next-work.md), section 4; the backfill below already copied what it had stored.
- Engagement over time (likes, views), and finding accounts to follow by themselves: accounts are added by hand, in Settings.
- Refreshing account info: a renamed account is not found again by itself. `not_found` accounts are never retried automatically (74 of 2,803 on 2026-10-15); a monthly re-check would do it.
- A bigger RapidAPI plan: on 100,000 requests per 31 days each account is polled roughly once a day (docs/status.md, item 2).

Tweets are triaged by the analysis pipeline like the other sources (`analyze/items.ts`; copies of one retweeted original are judged once), and can be read in Settings → Twitter → Tweets.

## Backfill from the old worker

The old Go worker's table (`tweets0x001`, on the prospector cluster) still holds the tweets of the past weeks: about 6,000 to 10,700 a day in early October, from about 1,000 accounts a day, which is more than our collector had stored for those days (its first poll of an account reads only one page). `pnpm collect:twitter:backfill` copies them:

```bash
read -rs LEGACY_DATABASE_URL; export LEGACY_DATABASE_URL     # paste the old pooler URL; nothing is echoed or kept in history
                                                             # (or put LEGACY_DATABASE_URL in your own machine's .env; never the server's)
pnpm collect:twitter:backfill -- --from 2026-10-03 --to 2026-10-10    # UTC dates, `to` not included
pnpm collect:twitter:backfill -- --days 7                            # or the last 7 days, up to now
```

It reads the old database **read only** (every query runs in `BEGIN READ ONLY` with a 30 s timeout, in pages of 5,000 ids with a pause between them) and writes to the database in `.env`. It prints both hosts first and refuses `defaultdb`. Tweets are keyed by their Twitter id, so a second run inserts nothing and a tweet the live collector already stored is never overwritten.

The old table has five columns (`id`, `tweet_id`, `tweet_text`, `created_at`, `username`), so an imported tweet differs from a live one:

| | live collector | imported from the old table |
|---|---|---|
| language, reply id | stored | empty |
| links in the text | expanded from the t.co links | still `https://t.co/…` |
| retweet text | the original's full text | cut at about 140 characters, with `RT @author: ` removed |
| retweet's original id | stored | none: `retweeted_external_id` is `legacy-rt:` plus a hash of the original author and the cut text, so the same tweet retweeted by ten accounts counts once in analysis |
| url | the original tweet's page | the account's own status page (X redirects a retweet to the original) |

Tweets from an account that is not in `twitter_accounts` are skipped and counted. `created_at` in the old table is UTC (checked against Twitter's snowflake ids for recent tweets; rows from 2025 are 3 hours off, which does not matter here). The old table's `id` is not a row count: about 100 ids are used per stored tweet, so the importer finds its starting point by binary search on the id index.

**Measured on 2026-10-09:** one day (8 Oct) was 24,000 old rows read and 10,318 imported, in 0.6 minutes, with no unknown accounts; 3,301 of them retweets, which collapse to 2,867 distinct originals.


## The API stopped sending screen names (2026-10-09)

Around 10:00 UTC on 2026-10-09 twitter-api45 started answering with `author: { rest_id, screen_name: null, name: null }` on every tweet (the author's numeric id only). The collector skipped every entry without a screen name, so it polled normally, spent quota, and stored nothing (`+0 tweets` in every line of its log) until this was found, about 17 hours later. `fillAuthors` ([timeline.ts](timeline.ts)) puts the names back: the timeline's own tweets get the account's username (matched by `rest_id`), a retweet's original takes the name from the `RT @name:` the retweet's text starts with, and an entry whose author cannot be told (a stranger's reply sitting in the timeline) is skipped. If the API sends names again, they are used as they come.
