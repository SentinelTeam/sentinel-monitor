# collect/twitter

Collects the timelines of the Twitter/X accounts in `twitter_accounts` and stores every new tweet in `tweets`. It is a long-running process, built like [collect/reddit](../reddit/): the registry is the queue, and all scheduling state lives in the database.

## How it works

![Accounts come from the settings page or the seed list into twitter_accounts, the queue; workers claim an account, ask the API for its timeline, insert the new tweets and reschedule it](../../docs/img/twitter-collector-machine.png)

- **Claiming.** Workers take the most urgent due account (lowest tier, then longest overdue). A crashed worker's lease expires and another worker takes the account.
- **Polling.** `timeline.php?screenname=…` returns 20 tweets per page, newest first. The job pages back with `cursor` until it reaches `newest_tweet_id`, at most 5 pages.
- **Intervals adapt** by at most ×2 per poll. Hitting the 5-page limit halves the interval.
- **Tiers.** The rule is in [rules.ts](rules.ts), shared with the seed and the settings API: tier 0 is the lists `signal`, `whitehouse` and `osint`; tier 1 is the topic lists (`russia-ukraine-nato`, `biorisk`, `econ`, `cyber` and others); tier 2 is everything else. Editing an account's lists changes how often it is polled.
- **Quota.** The client sends at most one request every 600 ms, and slows down further to spread what is left of the plan's quota (the `x-ratelimit-requests-*` headers) evenly until it resets.

## What gets stored

![One poll of a timeline: a retweet and an own tweet each become one row in tweets, with who wrote it and whose timeline it came from](../../docs/img/twitter-collector-poll.png)

One row per timeline entry, keyed by the tweet id.

- **Retweets.** `author`, `body` and `url` are the original tweet's (its full text, not the 140-character `RT @x: …` copy). `external_id` and `published_at` are the retweet's, and `retweeted_external_id` points at the original.
- **Text.** t.co links are replaced by the links they point to, and HTML entities are decoded.
- **Dropped.** Tweets older than 7 days (they appear on the first poll of a quiet account), pinned tweets, and unavailable tweets the API returns without an id or text.
- **Dates.** `published_at` falls back to the time inside the tweet id when the API's `created_at` is missing.
- **Authors.** The API sends an author's numeric id but not always a screen name. `fillAuthors` ([timeline.ts](timeline.ts)) puts the names back: the timeline's own tweets get the account's username (matched by id), a retweet's original takes the name from the `RT @name:` its text starts with, and an entry whose author cannot be told (a stranger's reply sitting in the timeline) is skipped.

Tweets go through the analysis pipeline like the other sources; copies of one retweeted original are judged once. They can be read in Browse.

## Running it

```bash
pnpm collect:twitter:seed                 # once: load the starting account list (safe to re-run)
pnpm collect:twitter                      # runs until stopped (Ctrl+C)
pnpm collect:twitter -- --minutes 4       # stop after 4 minutes (test runs)
pnpm collect:twitter:probe -- WhiteHouse  # print one page per account, write nothing
```

Needs `RAPIDAPI_KEY` (a RapidAPI key subscribed to twitter-api45) and `DATABASE_URL`.

## Which accounts it follows

Change them in **Settings → Twitter** of the reading pages, or through the API (`POST /twitter/accounts`, `PUT /twitter/lists/:name` and others: [api/twitter/routes.ts](../../api/twitter/routes.ts)). Changes need an administrator signed in.

- A new account is polled within minutes, starting at the interval of the tier its lists give it.
- An account whose lists change has its interval moved into the new tier's range, and an active one is polled sooner if the new interval is shorter.
- Pause stops the polling and keeps the tweets. An account with stored tweets cannot be removed (the tweets point at it), only paused.

The starting list is [seed/legacy-accounts.csv.gz](seed/): see [seed/README.md](seed/README.md).

## When an account fails

- The API answers **200 with an empty body** for an account that does not exist (renamed, suspended or deleted). Two empty answers in a row set `status = 'not_found'`, and the account is no longer polled. `user_id` is kept, so a renamed account can be found again later.
- Other errors back off: interval × 2^errors, at most a day. 429 and 5xx are retried inside the client.

Nothing retries a `not_found` account by itself. To poll one again, press "try again" on its row in Settings → Twitter, or in SQL, for example after fixing its username:

```sql
UPDATE twitter_accounts SET status = 'active', next_poll_at = now(), consecutive_errors = 0 WHERE username = '...';
```

## Files

```
collect/twitter/
  client.ts          the API client: one key, request spacing, retries
  scheduler.ts       claim an account (lease), reschedule, failures, adaptive intervals
  rules.ts           which tier a set of lists gives, and each tier's interval range
  timeline.ts        the API's JSON and how an entry becomes a row
  jobs/timeline.ts   the poll of one account
  main.ts            pnpm collect:twitter
  probe.ts           pnpm collect:twitter:probe
  seed.ts, seed/     pnpm collect:twitter:seed, and the list it loads
  legacy*.ts         pnpm collect:twitter:backfill: a one-time import from the table of an earlier tool; of no use without that database
```
