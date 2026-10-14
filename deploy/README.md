# Deploying to a server

1. `cd sentinel-monitor && git pull`
2. `docker compose -f deploy/docker-compose.yml up -d --build`

Run every command in this file from inside the `sentinel-monitor` directory.

## Database (first time only)

Do this before the first deploy. The database is a Postgres cluster with the pgvector extension. What's in it and how to change it: [store/README.md](../store/README.md).

1. **Create the cluster,** and a database named `sentinel_monitor` in it.
2. **Trusted sources:** add the server. Add your laptop too if you'll run the migrations from it.
3. **Connection pool:** create one for the app, in **transaction** mode. Its private (VPC) connection string is the `DATABASE_URL` in the server's `.env`, together with `DB_POOLER=true`.
4. **Create the tables.** Use the cluster's **direct** connection string, not the pool's, from any machine that has the repo (after `pnpm install`) and can reach the cluster:
   ```bash
   DATABASE_URL=<direct connection string> pnpm db:migrate
   ```
   Or from the server, with the image already built:
   ```bash
   docker compose -f deploy/docker-compose.yml run --rm -e DATABASE_URL=<direct connection string> news pnpm -s db:migrate
   ```
   This applies `store/migrations/`. It hasn't been run on the real cluster yet; see "Status" in `store/README.md`.
5. **Fill the poll queues** (subreddits and Twitter accounts), with the same `DATABASE_URL`:
   ```bash
   pnpm collect:reddit:seed
   pnpm collect:twitter:seed
   ```
6. **Check it:** run the three queries at the end of "Setting up a new database" in `store/README.md`. You should see 28 tables, the `vector` extension, and one applied migration per file in `store/migrations/` (7 as of `0006_chan_posts_post_no`).

Don't point any of this at a database that other tools use. Migrations create tables and views in the `public` schema.

## Settings

**Global, needed by every service** :

| Variable | |
|---|---|
| `DATABASE_URL` | the Postgres connection string |
| `DB_POOLER` | `true` when `DATABASE_URL` points at DigitalOcean's connection pooler (transaction mode) |
| `DB_POOL_MAX` | optional: connections per process, default 5. The cluster allows about 22 in total, shared with other tools |

## Services

| Service | What | Needs, besides the global settings |
|---|---|---|
| `reddit` | Reddit collector | Reddit script-app keys `REDDIT_1_*`, `REDDIT_2_*` (client id and secret, username, password, user agent) |
| `twitter` | Twitter collector (100k requests / 31 days; paces itself to last until the reset) | `RAPIDAPI_KEY`, subscribed to twitter-api45 |
| `rss` | RSS collector (`collect/news/rss`): 53 enabled RSS/Atom feeds, 18 of them Google Alerts | no keys: the feeds are public |
| `gdelt` | GDELT collector (`collect/news/gdelt`) | no keys: GDELT is public |
| `chan` | 4chan collector (`collect/chan`), two tiers in one process (one rate limiter): the live tier (every 2.5 minutes, new posts of live threads on /g/, /biz/, /his/, /k/, /int/, /news/ and /sci/) and the archive pass (every 30 minutes, each archived thread read once, forward only). **Needs migrations `0005_chan_threads` and `0006_chan_posts_post_no` applied before it starts** (see step 4 of "Database, first time only": run it again on an existing database, it applies only what is new) | no keys: 4chan's JSON API is public |
| `swpc` | NOAA space weather collector (`collect/news/swpc`): the alerts, watches and warnings of services.swpc.noaa.gov, every 15 minutes | no keys: a public JSON file |
| `anthropic` | Anthropic collector (`collect/news/anthropic`): the news, research and engineering posts of anthropic.com, found through its sitemap, every 3 hours | no keys: a public site |
| `gmw` | GMW military news collector (`collect/news/gmw`): the front page of mil.gmw.cn (Guangming Daily, in Chinese) every 6 hours | no keys: a public web page |
| `wikinews` | Wikipedia current events collector (`collect/news/wikinews`): the events of the last 3 day pages, every 3 hours | no keys: the MediaWiki API is public. Optional `WIKIPEDIA_USER_AGENT`: Wikimedia asks API clients to say who they are |
| `arxiv` | arXiv collector (`collect/news/arxiv`): the papers of cs.AI, cs.LG, cs.CL, cs.CV and stat.ML not stored yet, every 30 minutes | no keys: arXiv's API is public |
| `hn` | Hacker News collector (`collect/news/hackernews`): stories with 10+ points, once an hour | no keys: Algolia's HN search is public |
| `analyze` | Analysis pipeline (`analyze/`). Calls the LLM, so it costs money | `OPENROUTER_API_KEY`; optional `ANALYSIS_DAILY_CAP_USD` (default 20) |
| `api` | Reading API (`api/`): reports and story pages as JSON. **Mock data for now** (the week ending 2026-10-05, `api/mock/source.ts`) until it reads the database. Not published: only `report` reaches it, at `http://api:3006` | nothing; compose sets `API_HOST`. No database yet |
| `report` | Reading pages (`frontend/`, `next start`): Daily, Weekly and story pages, with their data from `api`. Published on `127.0.0.1:3005` only, so it needs a reverse proxy for HTTPS and login | nothing; compose sets `API_URL`. No database |

## Commands

`make` (no arguments), run from the repo folder, lists shortcuts for everything below: `make deploy s=analyze`, `make logs s=analyze`, `make status` (how analysis is going: the queue, the spend, the latest digests), `make errors`, `make load`, `make report`. It needs `make` (`sudo apt install make`). The raw commands are in this table.

| To… | Run |
|---|---|
| deploy a new version | `git pull`, then `docker compose -f deploy/docker-compose.yml up -d --build` |
| start only one service | `docker compose -f deploy/docker-compose.yml up -d --build gdelt` (any service name; `report` needs `api` too: `… up -d --build api report`) |
| see what's running | `docker compose -f deploy/docker-compose.yml ps` |
| follow logs | `docker compose -f deploy/docker-compose.yml logs -f reddit` (or `twitter`, `rss`, `gdelt`, `hn`, `arxiv`, `wikinews`, `gmw`, `anthropic`, `swpc`, `chan`, `analyze`, `api`, `report`) |
| restart one service | `docker compose -f deploy/docker-compose.yml restart rss` |
| stop one service | `docker compose -f deploy/docker-compose.yml stop analyze` |
| stop everything | `docker compose -f deploy/docker-compose.yml down` (ours only: the compose project is `sentinel`) |
