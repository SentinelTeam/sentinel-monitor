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
| `analyze` | Analysis pipeline (`analyze/`). Calls the LLM, so it costs money | `OPENROUTER_API_KEY`; optional `ANALYSIS_DAILY_CAP_USD` (default 20) and `ANALYSIS_CHAN=on` (4chan posts are analysed only with it; see [designs/analysis-chan.md](../docs/designs/analysis-chan.md)) |
| `asks` | Asks over a list of Twitter accounts (`analyze/asks-run.ts`): judges the tweets of an ask with a cheap model and writes one answer. Calls the LLM, so it costs money, counted toward the same daily cap as `analyze`. **Needs migration `0007_asks` applied before it starts** | `OPENROUTER_API_KEY`, `ANALYSIS_DAILY_CAP_USD` (shared with `analyze`); optional `MODEL_ASK_FILTER`, `MODEL_ASK_SUMMARY`. Built without review (docs/status.md) |
| `api` | Reading API (`api/`): the digests, the Twitter settings and asks, and the stored items, from the database; story and report pages are **still mock data** (`api/mock/source.ts`). **It hosts the login** (Better Auth: sign in with Google, the sessions) and checks every request: no cookie of a person who is allowed in, no answer. Not published: only `report` reaches it, at `http://api:3006` | the database (global settings) and the login settings below (`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_*`, `AUTH_*`). Without the secret it does not start in production |
| `report` | Reading pages (`frontend/`, `next start`): Digest, Weekly, Browse, Ask and Settings, and the sign-in page. It has **no database and no secrets of its own**: it passes the browser's cookie to `api` and shows what comes back. Published on `127.0.0.1:3005` only, so it needs a reverse proxy for HTTPS (see "Login" below) | `API_URL` (compose sets it) and `BETTER_AUTH_URL`, the public address, to send people to the sign-in page. (It is also handed the whole `.env`, see "Login") |

## Login

Every page and every call to the API needs a person who signed in with Google ([Better Auth](https://better-auth.com)). The login lives in the
**API** (`api/auth/`): `api` keeps the sessions and the roles in our database (tables `auth_*`, migrations `0009_auth` and `0010_roles`), reads the cookie of
every request and decides what the person may do. `report` only passes the browser's requests and cookies on (`frontend/lib/forward.ts`), so it
needs no database and no secrets, and the API refuses anything that arrives without a valid cookie, even from inside the network.

**Roles.** Everyone who signs in has one of three, stored on the user. A new person is a **reader**. An administrator changes roles in **Settings → Users**,
and a change takes effect at the person's next click.

| Role | Can open |
|---|---|
| `reader` | the Digest and the Weekly |
| `analyst` | also **Browse** and **Ask** |
| `admin` | everything: also **Settings** (the Twitter accounts and lists) and **Users** (roles, bans) |

The menu shows only what the role opens; a page the role does not open sends the person to a page that says what is missing; and the API refuses the data
anyway (`api/auth/access.ts` is the one table of who may do what). An administrator can also **ban** a person (their sessions end and they cannot sign in
again until unbanned). Nobody can change or ban themselves, and the addresses in `AUTH_ADMIN_EMAILS` are administrators whatever is stored, so the people who
run the system cannot lock themselves out (the Users screen shows them as fixed; change that list in `.env`).

Who may sign in, and the first administrators, are set in the `.env` that `api` reads:

| Variable | |
|---|---|
| `AUTH_ALLOW_ANY_GOOGLE_ACCOUNT` | `true`: anyone with a verified Google account may sign in (as a reader until an admin says more). Then the two lists below are not looked at |
| `AUTH_ALLOWED_DOMAINS`, `AUTH_ALLOWED_EMAILS` | without the switch above: email domains, and single addresses, that may sign in. With none of these and no switch, nobody can sign in |
| `AUTH_ADMIN_EMAILS` | **always administrators**, whatever role is stored. Make yourself one here first; everyone else is made in Settings → Users |
| `BETTER_AUTH_URL` | the address people use, with `https://`: `https://monitor.sentinel-team.org`. The Google redirect, the cookies and the origin that may make changes depend on it. `report` needs it too (in the same `.env`) |
| `BETTER_AUTH_SECRET` | a secret for the session cookies: `openssl rand -base64 32`. Without it `api` does not start in production. Do not change it casually: everyone is signed out |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | the Google OAuth client, below |

With open sign-in, anyone in the world can make an account, so **Browse** (the raw text of every collected item) and **Ask** (which spends LLM money) are for
analysts and above, not for readers: be careful whom you promote, and ban abuse in Settings → Users. An address removed from the allowed lists loses
access at its next request, even with a session. If exactly one domain is allowed, no single addresses and no open sign-in, Google itself also refuses
other accounts. A change made from a browser must come from `BETTER_AUTH_URL` (the `Origin` header), as a second lock besides the cookie's `SameSite=Lax`.

**The Google client** (once, in the Google Cloud console, in the project of the organisation): *APIs & Services → OAuth consent screen*
(type *Internal* if the team is a Workspace, so only the domain can ever sign in), then *Credentials → Create credentials → OAuth client
ID → Web application*, with the authorised redirect URI `<BETTER_AUTH_URL>/api/auth/callback/google` (exactly that, with `https://`).

**The reverse proxy** (nginx) must pass the address and the scheme on, or the login redirects to the wrong place:
`proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`

**On a developer's machine** the login is on too: `pnpm api:dev` and `pnpm frontend:dev` need you signed in, like the server. Put the login settings
(above) in your own `.env`, with `BETTER_AUTH_URL=http://localhost:3005` and the redirect URI `http://localhost:3005/api/auth/callback/google` in the
Google client. To work without signing in, say so explicitly: `AUTH_MODE=off pnpm api:dev` and `AUTH_MODE=off pnpm frontend:dev`. It needs
`NODE_ENV=development` as well, which both dev commands set, so an `AUTH_MODE=off` left in a server's `.env` changes nothing.

**Not done:** `report` is still handed the whole `.env` (compose's `env_file`), secrets it does not use included; a separate small env file for
it would end that. Nothing in the app records who changed what. Roles cannot be given per page or per source, only the three above.

## Deploying the Twitter settings, Browse, Ask and the login (first time)

1. **Migrations `0007_asks`, `0009_auth` and `0010_roles`** (new tables, and three new columns with defaults on the new `auth_user`; nothing existing is touched): `pnpm db:migrate` with the direct connection string, as in "Database" above. (`0008` is the analysis of 4chan.)
2. **`.env`**: the login settings above, at least `AUTH_ADMIN_EMAILS` (your own address) and either `AUTH_ALLOW_ANY_GOOGLE_ACCOUNT=true` or the allowed lists. There is no other secret to make: the pages prove nothing to the API but the person's cookie.
3. **Start the services**: `docker compose -f deploy/docker-compose.yml up -d --build api report asks`. `api` now needs the secret to start; `report` carries the pages and the sign-in, so it must be rebuilt too.
4. **Check**: open the address: it must send you to the sign-in page. Sign in as one of `AUTH_ADMIN_EMAILS`: the menu shows Browse, Ask and Settings; `/browse` (items must appear), `/settings` (the accounts and lists must load) and `/settings/users` (you, as a fixed administrator) work. Then sign in with another Google account: it is a reader, sees only the Digest, and the other pages say what is missing; make it an analyst from Settings → Users and reload. Then `docker compose -f deploy/docker-compose.yml logs asks` (it prints "Asks worker started", then stays quiet until an ask is made), and `... logs api` (it must not say that nobody can sign in).

The login was tested with real signed sessions on a test database, and end to end through both servers, but **not with a real Google sign-in** (that needs the client above).

## Commands

`make` (no arguments), run from the repo folder, lists shortcuts for everything below: `make deploy s=analyze`, `make logs s=analyze`, `make status` (how analysis is going: the queue, the spend, the latest digests), `make errors`, `make load`, `make report`. It needs `make` (`sudo apt install make`). The raw commands are in this table.

| To… | Run |
|---|---|
| deploy a new version | `git pull`, then `docker compose -f deploy/docker-compose.yml up -d --build` |
| start only one service | `docker compose -f deploy/docker-compose.yml up -d --build gdelt` (any service name; `report` needs `api` too: `… up -d --build api report`) |
| see what's running | `docker compose -f deploy/docker-compose.yml ps` |
| follow logs | `docker compose -f deploy/docker-compose.yml logs -f reddit` (or `twitter`, `rss`, `gdelt`, `hn`, `arxiv`, `wikinews`, `gmw`, `anthropic`, `swpc`, `chan`, `analyze`, `asks`, `api`, `report`) |
| restart one service | `docker compose -f deploy/docker-compose.yml restart rss` |
| stop one service | `docker compose -f deploy/docker-compose.yml stop analyze` |
| stop everything | `docker compose -f deploy/docker-compose.yml down` (ours only: the compose project is `sentinel`) |
