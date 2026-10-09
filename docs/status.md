# Status

**As of 2026-10-04, 23:08 UTC.** The next step is the deployment ([deploy/README.md](../deploy/README.md)). Everything below the "What runs where" section is what's open.

## What runs where

**Nothing is collecting or analyzing right now.** The laptop runners were stopped on 2026-10-04 at 23:07 UTC, ready for the server. **Collection has a gap from that moment until the server starts.** Reddit can't backfill beyond about its last 1,000 items per listing, so start the server soon.

| Where | What | State |
|---|---|---|
| Laptop | Reddit collector, news collector, digest page (`next dev`) | **stopped** 2026-10-04 23:07 UTC (tmux session `sentinel` closed). They ran there from 2026-10-04 ~20:00 UTC |
| Laptop | Analysis scheduler | **stopped** since the failed runs 16–18. The cause (deadlock, repeated work) is fixed in `95c2c11` |
| Laptop | Twitter collector | never run continuously. Tested only (~1,780 tweets). Has its own RapidAPI key since 2026-10-04 (see below); starts with the server |
| Laptop | Reading pages + reading API | dev only, on mock data: `pnpm api:dev` and `pnpm frontend:dev` (the old digest page and `pnpm digest` were removed on 2026-10-05; the one stored digest stays in the `digests` table) |
| Laptop, Docker | Test database (`deploy/test-db.yml`) | only for integration tests: `pnpm test:db` to start, `docker compose -f deploy/test-db.yml down` to stop |
| DigitalOcean, cluster `db-pgsql-nyc3-66031` | Database `sentinel_monitor`: our schema and all collected data | live |
| — | Server (droplet) | not created yet: see [deploy/README.md](../deploy/README.md) |

To run things locally again in the meantime: `pnpm collect:reddit -- --workers 12`, `pnpm collect:rss`, `pnpm frontend:dev`. Don't run them on the laptop and the server at the same time.

**The same cluster also holds `defaultdb`, the live data of usul, the old Twitter worker and dredge4us.** Never point `DATABASE_URL` or `drizzle-kit push` at it: push would offer to drop their tables. The cluster allows about 22 connections in total, shared with those tools. Hence `DB_POOL_MAX=5` locally and the connection pooler on the server.

## State by layer

| Layer | Done | Not done |
|---|---|---|
| Collect: news | article text service (`collect/news_text`); 44 RSS feeds (`collect/news/rss`, every 30 min; 18 of them Google Alerts), its own compose service; GDELT (`gdelt/`, own compose service, every 15 min; a 7-day backfill command exists, built 2026-10-09, run once it is run on the real database) | Hacker News, arXiv, Wikipedia current events, GMW; Anthropic scraper (rsshub returns 403); check whether DSCA's feed moved |
| Collect: news text | `collect/news_text`: fetches the article page for news rows with only a snippet (built 2026-10-08, untested on the real database) | retry for timeouts, per-site politeness |
| Collect: Reddit | Queue-based collector, 2 keys in a pool, 1,146 active subreddits ([reddit-collector.md](designs/reddit-collector.md)); a posts backfill (`pnpm collect:reddit:backfill`, built 2026-10-09, not yet run on the real database) | Score refresh, subreddit info, discovery; country codes for ~150 `country` subreddits; fewer database round trips per job (uses ~116 of 200 requests/min) |
| Collect: Twitter | Queue-based collector, 2,803 accounts ([twitter-collector.html](designs/twitter-collector.html)); a backfill from the old worker's table (`pnpm collect:twitter:backfill`, built 2026-10-09, not yet run on the real database) | A bigger RapidAPI plan (item 4); `not_found` accounts are never retried (add a monthly re-check); a week of side-by-side comparison with the old worker |
| Collect: 4chan | — | deferred |
| Store | 23 tables, `analyzable_items` and `desk_stories` views ([store-sketch.html](designs/store-sketch.html)) | **Migration baseline** (below); outlets table; story merging and closing; analyst refs |
| Analyze | Item by item: enqueue → stage 1 (cheap model) → stage 2 (full text) → one daily report in `digests`, with leases for concurrent workers and a daily cost cap ([analysis-pipeline.md](designs/analysis-pipeline.md), [analyze/README.md](../analyze/README.md)). Built 2026-10-08, **never run on real items or the real model**. The stories pipeline ([analysis-stories.md](designs/analysis-stories.md)) is built but no longer runs | Measure the thresholds on real items; the reading API and pages for a report of items (they are built on stories); stories between stage 2 and the report; extraction (entities, events, claims); a quality check against labeled samples |
| Report | **Digest** (the daily report of items): API `/digests` and the page `/digest` on real data, from the `digests` table (summary, "don't miss", sections by desk, every point with its sources, links to the source and to the Reddit discussion, why each item is there). Reading API (`api/`, Express) and reading pages (`frontend/`, Next.js workspace package): Daily, Weekly, story page, still on mock data | The Daily/Weekly/story pages on real data (they are built on stories); per-analyst access; the digest page has never been looked at with a real day's report |
| Infra | Compose for one droplet, guide ([deploy/README.md](../deploy/README.md)) | Not yet run on a server; alerts; per-component database users; smaller image |
| Tests | Vitest: 12 files, 63 tests (unit + integration on a local Postgres). CI: GitHub Actions runs `typecheck`, `test` and `test:integration` on every push to main and every PR (`.github/workflows/ci.yml`) | **Failures while processing items, above all the LLM provider failing** (item 9); Reddit writes and job claiming, Twitter scheduler, news collector end to end |

## Open items, by priority

1. **Deploy** ([deploy/README.md](../deploy/README.md)). Waiting on: droplet in NYC3 in the database's VPC, trusted source, connection pool (transaction mode), DNS record, the login password hash.
   - **Before starting `analyze` on the server**, make analysis start at deployment time instead of the old backlog. Otherwise it continues from the last finished run's watermark (20:06 UTC on 2026-10-04):
     ```sql
     INSERT INTO runs (pipeline, window_start, window_end, status, finished_at)
     VALUES ('analysis', now(), now(), 'done', now());
     ```
     The backlog collected before then stays stored but unanalyzed.
2. **Article text service: built 2026-10-08, UNTESTED against the real database and not deployed.** `collect/news_text` ([README](../collect/news_text/README.md)) fills `news_articles.body` from the article page; analysis skips news rows until the service has looked at them. Needs migration `0001_news_text_status` (`pnpm db:migrate`) and the new compose service `text`. Still open: a retry for timeouts, per-site politeness, GDELT's own fields (themes, people, locations) as extra context.
3. **Rotate four database passwords:** the three pasted in chat on 2026-10-03/04 (`doadmin` on clusters `…66031` and `…46613`, `rsa_app` on `…94422`), and the `doadmin` password committed in the old reddit repo's `migrations/migrate.sh` (cluster `…94422`).
4. **Bigger RapidAPI plan for our Twitter collector.** Since 2026-10-04 it has its own key (twitter-api45, separate subscription from the old worker's 1.5M one), on a plan of **100,000 requests / 31 days**: about 3,200/day, so each of the 2,803 accounts gets roughly one poll a day instead of the ~6,000 requests/day the design assumes. Waiting on the manager's OK for a plan of about 180k/month or more; then swap `RAPIDAPI_KEY` in the server's `.env` (if the key changes) and `docker compose -f deploy/docker-compose.yml restart twitter`. The old Go worker on Nuño's host keeps the old key (`/home/sealtiel/twitter-tools/backend/.env`).
5. **Clean up duplicate stories** from the failed runs 17 and 18 (about 140, created before the fix). It's a delete on the real database, so it needs an explicit OK.
6. **Migration baseline.** Since `db:push` started asking interactive questions, schema changes were applied as hand-picked SQL from drizzle-kit's output, and nothing records how the database got here. Plan: generate `store/migrations/0000_baseline.sql` (plus `CREATE EXTENSION vector`), apply it to a scratch database and compare with `sentinel_monitor`, then record it as applied in `drizzle.__drizzle_migrations`. From then on: `pnpm db:generate` → review → commit → `pnpm db:migrate`. (`drizzle-kit pull --init` does this in newer versions; ours, 0.31.11, doesn't have it.)
7. **Analysis cost.** Real runs on 2026-10-04 spent ~$11.30 in a few hours of catch-up. Attach cost grows with the number of open stories (up to 300 cards per call). Levers: attach on Luna, fewer cards, update only stories with new evidence, a stricter relevance cut. Measure the steady-state volume after deployment, then set `ANALYSIS_DAILY_CAP_USD` (default 20).
8. **`triage.v2`:** Reddit discussion threads become stories ("Reddit users debate…"), and scopes are too generous. Discussion should count only when it carries new information.
9. **Tests:** the gaps listed under Tests above. CI is in place since 2026-10-06; new tests run there automatically.
   - **First: what happens when processing an item fails, above all when the LLM provider fails** (OpenRouter, or whichever provider is behind it). It's the most common failure: timeouts, 429s, 5xx, an answer that doesn't match the schema. Nothing tests it today; `test/fake-llm.ts` always answers.
   - Today's behaviour, from the code: `analyze/lib/openrouter.ts` tries 3 times (2 s, 4 s apart) and gives up at once on other 4xx. After that, the stage catches the error, logs it and goes on: a triage batch counts as `unlabeled`, an attach batch as `unassigned`, a story update as `update_failed` (the story keeps its old summary). **The run still finishes `done` and the window moves on, so those items are never processed again.** The only trace is the count in `runs.counts`.
   - Tests to write (integration, with the fake LLM made to fail on demand): a provider that fails once and then answers (the retry works); one that always fails (what happens to the items and to the run: decide whether they should be retried in a later run instead of dropped); a non-retryable 4xx; an answer that doesn't match the schema; a budget or cost cap hit mid-run.
   - Then the other failure paths: the database dropping mid-run, a collector's API failing (Reddit, RapidAPI, a feed), a story update that fails halfway.
10. **Docs drift:** the root `README.md` and `collect/*/README.md` still describe the earlier plan (sync jobs, moving the old Go code in, an `items` table). The current design is in `docs/`.

## Costs so far

- OpenRouter: ~$11.30 in real analysis runs plus ~$1.30 in test runs on 2026-10-04.
- Reddit API: free tier (2 keys × 1,000 requests / 10 min).
- RapidAPI twitter-api45: our own key on the 100k-requests/31-days plan (since 2026-10-04). The old worker has its own 1.5M plan.
- Database: the existing DigitalOcean cluster.
