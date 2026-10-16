# Status

**As of 2026-10-12.** 

## What runs where

Everything runs on one droplet from [deploy/docker-compose.yml](../deploy/docker-compose.yml), deployed with `make deploy` (a `git pull`, then a rebuild). The database is the DigitalOcean cluster `db-pgsql-nyc3-66031`, database `sentinel_monitor`. Deploy steps: [deploy/README.md](../deploy/README.md). Shortcuts: `make help`.

| Compose service | What it does | State |
|---|---|---|
| `reddit` | Reddit collector, 12 workers, 2 keys | live  |
| `twitter` | Twitter collector. | live |
| `rss` | 53 feeds, every 30 min (18 are Google Alerts) | live |
| `hn` | Hacker News stories with 10+ points, every hour | live (since 2026-10-13) |
| `arxiv` | papers of cs.AI/LG/CL/CV/stat.ML, every 30 min, paged back until one is stored | live (since 2026-10-13); fixed 2026-10-14: the first version read only the newest 200 and missed 57% of the papers of four days, see its README |
| `wikinews` | Wikipedia current events, last 3 day pages, every 3 h | live (since 2026-10-13) |
| `gmw` | GMW military news (Chinese), front page every 6 h | live (since 2026-10-14) |
| `anthropic` | Anthropic's news, research and engineering posts, from its sitemap, every 3 h | live (since 2026-10-14) |
| `chan` | 4chan, two tiers: live threads followed every 2.5 min and archived threads read once more (7 boards), stored in `chan_posts` | built 2026-10-15, not deployed yet; needs migrations `0005` and `0006` first |
| `swpc` | NOAA space weather alerts, every 15 min | built 2026-10-14, not deployed yet |
| `gdelt` | GDELT GKG, every 15 min | live  |
| `text` | Article text service: fetches the page for news rows that have only a snippet | live |
| `analyze` | Item-by-item pipeline: enqueue, stage 1, stage 2, daily report after 06:00 UTC, weekly report | live, **no daily cost cap** (`ANALYSIS_DAILY_CAP_USD=none`|
| `api` | Reading API (Express), not published | live |
| `report` | Reading pages (Next.js) | live |

Backfills run by hand: GDELT (Oct 2–8), tweets from the old Go worker's table (Oct 3–9, retweets included), Reddit posts (`/new`, deep). Done or run as of 2026-10-09. Shouldnt be a thing this week as we should have enough from our workers.

`pnpm collect:*` and `pnpm analyze` can still run on a laptop, but not at the same time as the server's copy.

**The same cluster also holds `defaultdb`, the live data of usul, the old Twitter worker and dredge4us.** Never point `DATABASE_URL` or `drizzle-kit push` at it: push would offer to drop their tables. 

The cluster allows about 50 some connections in total, shared with those tools. Hence `DB_POOL_MAX=5` locally and the connection pooler on the server.

Test database for integration tests only: `pnpm test:db` to start, `docker compose -f deploy/test-db.yml down` to stop.

## State by layer

| Layer | Done | Not done |
|---|---|---|
| Collect: news | `collect/news/rss` (53 feeds), `collect/news/gdelt` (with a backfill command), `collect/news/hackernews`, `collect/news/arxiv`, `collect/news/wikinews`, `collect/news/gmw`, `collect/news/anthropic`, `collect/news/swpc`, article text service | Check whether DSCA's feed moved; GDELT's own themes, people and locations as extra context |
| Collect: news text | `collect/news_text`: Readability, then lynx as a fallback | retry for timeouts, per-site politeness; news rows judged on a snippet before the service existed (`kept`, `failed`) need a re-fetch and a requeue (enqueue's text gate applies only once) |
| Collect: Reddit | Queue-based collector, 2 keys in a pool, 1,146 active subreddits ([reddit-collector.md](designs/reddit-collector.md)); posts backfill | Score refresh, subreddit info, discovery; country codes for ~150 `country` subreddits; fewer database round trips per job (uses ~116 of 200 requests/min); the old reddit tool's `rsa_dev.post_snapshots` (~16k subreddits, ends 2026-10-03) is not imported: decide between the full history and only the slice analysis uses |
| Collect: Twitter | Queue-based collector, 2,803 accounts ([twitter-collector.html](designs/twitter-collector.html)); backfill from the old worker's table; logs what a poll skips; `make status` warns when a collector has stored nothing for too long | A bigger RapidAPI plan (item 2); `not_found` accounts are never retried (add a monthly re-check) |
| Settings: Twitter | Page `/settings` with Accounts and Lists views, on the API under it: `/twitter/accounts` and `/twitter/lists` (read open; changes need `API_WRITE_TOKEN`, pasted once in the page). Adding an account or editing a list sets its tier and poll interval with the collector's rules (`collect/twitter/rules.ts`); an account with stored tweets can be paused but not removed. The pages reach the API through a proxy (`frontend/app/api`) | Not tried in a browser; a CLI over the same endpoints; Reddit, news feeds and 4chan sections; a login to replace the token |
| Ask over a list (Twitter) | **Built 2026-10-16 with the design's suggested defaults, without review: NEEDS FURTHER REVIEW.** An ask is two questions (which tweets count, what the answer should say) over a list or some accounts, for the last 1 to 30 days. `POST /twitter/asks` picks the tweets (a retweeted original counts once, at most 10,000) into `ask_items`; the worker `analyze:asks` (compose service `asks`) judges them 25 at a time with the cheap model, then writes one answer with citations from the newest 400 that passed; the page `/ask` makes an ask and each ask has its own address, `/ask/14`, with its progress, the answer and the tweets. Design: [twitter-ask.html](designs/twitter-ask.html). Costs count toward `ANALYSIS_DAILY_CAP_USD` | **Never run against the real model**: the two prompts (`analyze/prompts/ask-*.v1.md`) and the cost figures ($0.00155 per call of 25, $0.12 for the summary) are untested or estimated, and no ask of real size has run. The five defaults were taken without a decision: the 10,000 cap, the shared daily budget, a summary of the newest 400, 7 days by default, every ask kept. Page not tried in a browser. **Not deployed**: migration `0007` (`db:migrate`), the `asks` service, and `API_WRITE_TOKEN`. Not designed: a summary of more than 400 tweets, deleting old asks, saved weekly asks per list |
| Browse | Page `/browse` and `GET /items`: every item we store, of every source (news, Reddit posts and comments, tweets, 4chan), newest first, with a kind, a source (part of a feed, subreddit, account or board), a search of the words, a period (up to 30 days) and, for tweets, a list. Read only, whether or not the analysis ever judged the item. It replaces the Tweets view of Settings and the route `/twitter/tweets` | Not tried in a browser; no result count; a broad search over Reddit comments (4 million a week) is cut off after 15 s and the page says to narrow it; the filter is a `ILIKE` on unindexed text; the state is not in the address, so a view cannot be shared |
| Collect: 4chan | `collect/chan`, 7 boards: the live tier (threads followed while alive, new posts every 2.5 min) and the archive pass (each thread read once when archived, forward only, ledger in `chan_threads`); built 2026-10-15, see its README. **Analysis built 2026-10-16, off by default** (`ANALYSIS_CHAN=on`; every post is an item, a reply is judged with its thread as context; [designs/analysis-chan.md](designs/analysis-chan.md)) | Trying the 4chan prompts on the real model, then turning the analysis on (needs migration `0008` and `analyze`, `api`, `report` deployed first); monitoring of hot threads (not designed); `/pol/` and other boards |
| Store | Migrations `0000`–`0008` (init, news text status, `analyzable_items` as a table, weekly digests, weekly topic, `chan_threads`, `chan_posts.post_no`, asks, 4chan posts in the analysis queue); `store/README.md` | **Migration baseline** (item 4); outlets table; story merging and closing; analyst refs |
| Analyze | Item by item: enqueue → stage 1 (cheap model) → stage 2 (full text) → one daily report in `digests`, with leases, workers per stage, a stale cutoff (published more than 7 days ago) and an optional cost cap ([analysis-pipeline.md](designs/analysis-pipeline.md), [analyze/README.md](../analyze/README.md)). A weekly report from the daily ones (`pnpm analyze:weekly`, with citations through `pnpm analyze:cite`), and a weekly about one topic. The stories pipeline ([analysis-stories.md](designs/analysis-stories.md)) is built, lives in `analyze/stories/` and no longer runs | Thresholds (stage 1 pass score 5 looks too loose); stage 2 is the bottleneck, comments are 93% of the volume and yield 0.6%; desk assignment (the biggest desk makes Military a grab-bag); stories between stage 2 and the report; extraction (entities, events, claims); a quality check against labeled samples |
| Report | **Digest** (daily report of items): API `/digests`, page `/digest`. **Weekly digest**: API `/weekly-digests`, page `/digest/week` (top storylines of a desk, week in brief, sources with direct links). Both on real data. The weekly citations and the topic weekly are untested on the real model at the time of their commits | Daily, Weekly (old) and story pages are still on mock data and built on stories; the Reports menu and the Explore tab are hidden for that reason; per-analyst access |
| Infra | Compose for one droplet, `Makefile` (`make help`, `status`, `logs`, `errors`, `report`, `weekly`…) | alerts; per-component database users; smaller image |
| Tests | Vitest unit and integration tests, in each folder's `tests/` and in `analyze/tests`. CI (GitHub Actions) runs `typecheck`, `test` and `test:integration` on every push to main and every PR | **Failures while processing items, above all the LLM provider failing** (item 6); Reddit writes and job claiming, Twitter scheduler, news collector end to end |

## Open items, by priority

What the manager asked for next (a CLI, markdown export, a subdomain, original-source search, the long tail) is in [next-work.md](next-work.md).

1. **Analysis cost and throughput.** There is no cap. The last measured spend was about $17–22 an hour in the 2026-10-09 catch-up (about $165 in total by then), and stage 2 is the bottleneck. Levers: a stricter stage 1 threshold, comments last, a cap again. Measure the steady state, then decide.
2. **Bigger RapidAPI plan for our Twitter collector.** Since 2026-10-04 it has its own key (twitter-api45) on a plan of **100,000 requests / 31 days**: about 3,200 a day, so each of the 2,803 accounts gets roughly one poll a day instead of the ~6,000 requests a day the design assumes. Waiting on the manager's OK for a plan of about 180k a month or more; then swap `RAPIDAPI_KEY` in the server's `.env` and `docker compose -f deploy/docker-compose.yml restart twitter`. The old Go worker on Nuño's host keeps the old key.
3. **Clean up duplicate stories** from the failed runs 17 and 18 (about 140, created before the fix, in the old stories pipeline). It's a delete on the real database, so it needs an explicit OK. It may no longer matter if the stories tables are rebuilt.
4. **Migration baseline.** Migrations `0000`–`0008` exist and `db:migrate` is the way now, but schema changes made before 2026-10-06 were applied as hand-picked SQL. Check that `0000_init` matches `sentinel_monitor` and is recorded in `drizzle.__drizzle_migrations`.
5. **`triage.v2`:** Reddit discussion threads become stories ("Reddit users debate…"), and scopes are too generous. Discussion should count only when it carries new information.
6. **Tests: when the LLM provider fails.** The most common failure (timeouts, 429s, 5xx, an answer that doesn't match the schema). The item pipeline is designed so that provider failures don't count as attempts and bad answers do (three, then `failed`), but this is only tested against `test/fake-llm.ts`, which always answers. Tests to write, with the fake made to fail on demand: fails once then answers; always fails; a non-retryable 4xx; a bad answer; a cost cap hit mid-run. Then the other paths: the database dropping mid-run, a collector's API failing, a story update failing halfway.
7. **Reader pages on real data:** Daily, Weekly (old) and story pages, then the Reports menu and Explore. They need a view of the item-based reports, or the stories layer.
8. **Docs drift:** the root `README.md` and `collect/news/README.md` still describe the earlier plan (Go collectors, an `items` table). The current design is in `docs/`.
9. **Rotate the database passwords.** Pasted in chat on 2026-10-03/04 and again later: `doadmin` on clusters `…66031` and `…46613`, `rsa_app` on `…94422`, the legacy prospector cluster, and the `doadmin` password committed in the old reddit repo's `migrations/migrate.sh` (cluster `…94422`). Later, but before anyone else gets access.
10. **Check the server's clock** (found 2026-10-15, hypothesis, not confirmed). The pattern of GDELT's clamped dates (see `next-work.md`, "Double check date") is what a server clock about 10 minutes slow would produce. To check, on the server: `date -u` against `curl -sI https://www.google.com | grep -i '^date:'`, and `timedatectl` (look for `System clock synchronized`). If it is slow, `collected_at` of every collector is off by that much, items published in the last few minutes get the fetch time as their date in every collector (the "date in the future" rule), the 06:00 UTC digest runs late, and the logs do not match other clocks. The fix is on the server (turn on time sync: `sudo timedatectl set-ntp true`, `chronyc tracking`), not in the code. A step of the clock does not disturb the loops: they wait with monotonic timers.

## Costs so far

- OpenRouter: about $165 in total by 2026-10-09 (item 1), after ~$11.30 in the first real runs on 2026-10-04.
- Reddit API: free tier (2 keys × 1,000 requests / 10 min).
- RapidAPI twitter-api45: our own key on the 100k-requests/31-days plan. The old worker has its own 1.5M plan.
- Database: the existing DigitalOcean cluster.
