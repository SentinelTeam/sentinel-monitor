# Deploying to a server

1. `cd sentinel-monitor && git pull`
2. `docker compose -f deploy/docker-compose.yml up -d --build`

Run every command in this file from inside the `sentinel-monitor` directory.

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
| `news` | News collector (`collect/traditional-news/rss`) | no keys: the feeds are public |
| `gdelt` | GDELT collector (`collect/traditional-news/gdelt`) | no keys: GDELT is public |
| `analyze` | Analysis pipeline (`analyze/`). Calls the LLM, so it costs money | `OPENROUTER_API_KEY`; optional `ANALYSIS_DAILY_CAP_USD` (default 20) |
| `api` | Reading API (`api/`): reports and story pages as JSON. **Mock data for now** (the week ending 2026-10-05, `api/mock/source.ts`) until it reads the database. Not published: only `report` reaches it, at `http://api:3006` | nothing; compose sets `API_HOST`. No database yet |
| `report` | Reading pages (`frontend/`, `next start`): Daily, Weekly and story pages, with their data from `api`. Published on `127.0.0.1:3005` only, so it needs a reverse proxy for HTTPS and login | nothing; compose sets `API_URL`. No database |

## Commands

| To… | Run |
|---|---|
| deploy a new version | `git pull`, then `docker compose -f deploy/docker-compose.yml up -d --build` |
| start only one service | `docker compose -f deploy/docker-compose.yml up -d --build gdelt` (any service name; `report` needs `api` too: `… up -d --build api report`) |
| see what's running | `docker compose -f deploy/docker-compose.yml ps` |
| follow logs | `docker compose -f deploy/docker-compose.yml logs -f reddit` (or `twitter`, `news`, `gdelt`, `analyze`, `api`, `report`) |
| restart one service | `docker compose -f deploy/docker-compose.yml restart news` |
| stop one service | `docker compose -f deploy/docker-compose.yml stop analyze` |
| stop everything | `docker compose -f deploy/docker-compose.yml down` (ours only: the compose project is `sentinel`) |
