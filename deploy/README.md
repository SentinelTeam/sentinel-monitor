# Deploying to a server

Everything runs on one machine from [docker-compose.yml](docker-compose.yml): the collectors, the analysis, the API and the pages, each a
container built from the same image. The database is not part of it: you bring one.

Run every command in this file from inside the `sentinel-monitor` directory. Every `docker compose` command carries `--env-file .env`; why is in "Which service gets which settings".

## What you need

- **A Linux server with Docker** and its compose plugin (`docker compose version` must answer), and git. `make` is optional: it gives the shortcuts under "Commands".
- **A Postgres database.** Your own, or the one that comes with compose: see "Database".
- **An OpenRouter key.** The analysis reads every item with a model through [OpenRouter](https://openrouter.ai), and that costs money: at most `ANALYSIS_DAILY_CAP_USD` a day (default 20).
- **To let people read it:** an address (a domain) and a reverse proxy on the server that adds HTTPS, because the pages listen on `127.0.0.1:3005` only. **To let people sign in:** a Google OAuth client. Both are under "Login".

## First time

1. **Get the code.**
   ```bash
   git clone https://github.com/SentinelTeam/sentinel-monitor.git
   cd sentinel-monitor
   ```
2. **Make `.env`.** Compose reads it for every service and does nothing without it.
   ```bash
   cp .env.example .env
   ```
   Four lines are enough for the core (the news collectors, the analysis and the pages). They are section 1 of the file, the only lines in it that are not commented out. Everything else can stay as it is.

   | Variable | |
   |---|---|
   | `DATABASE_URL` | the database: "Database" below |
   | `OPENROUTER_API_KEY` | the analysis |
   | `BETTER_AUTH_SECRET` | `openssl rand -base64 32`. The API does not start without it |
   | `BETTER_AUTH_URL` | the address people will use, with `https://` |

   The Google client (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) is needed only for signing in. The Digest, the Weekly and the Map show without it.
3. **Create the tables:** "Database" below. The command lists the migrations that are waiting (all of them, on a new database) and asks before it applies them.
4. **Start the core.** The first build takes several minutes.
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml up -d --build
   docker compose --env-file .env -f deploy/docker-compose.yml ps        # 13 services, all "Up"
   ```
   The first thing to start is `migrate`, which only looks: `docker compose --env-file .env -f deploy/docker-compose.yml logs migrate` must say "The database is up to date".
5. **Put the reverse proxy in front** ("The reverse proxy" under "Login") and, to sign in, make the Google client and the first administrator (same section).
6. **Wait for the first digest.** The collectors store items within minutes, and the analysis reads them as they arrive
   (`docker compose --env-file .env -f deploy/docker-compose.yml logs -f analyze`). The daily report is made once a day, after 06:00 UTC, from the items published in
   the day that just ended, so the first one comes after the next 06:00 UTC. To make the report of the day that last ended now, from what has been analysed of it so far:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml exec analyze pnpm -s analyze:report
   ```

Then add what you have keys for: "What starts".

## Deploying a new version

```bash
make deploy
```

It pulls, builds, and then looks at the database. If the new version brings migrations (new files in `store/migrations/`) it lists them and
asks **"Apply them now? [y/N]"** before it restarts anything. Answer `y` and it applies them, then restarts the services. If one fails it
says why, applies none, and stops there: the services keep running on the old version. Answer `N` and it restarts the services without them;
what needs a new table fails until you apply them.

**Deploy one service when you changed one:** `make deploy s=analyze` (or `s="api report"`). Any change to the code changes the image of every
service, so a plain `make deploy` restarts all of them, each finishing what it has in hand first. That is fine, and not needed for a change that
touches one service.

**Old images pile up.** Every build leaves the previous image on the disk. Once in a while: `docker image prune -f` (it removes only images that
no container uses), and `docker system df` shows what docker takes.

Without `make`, the same by hand:

```bash
git pull
docker compose --env-file .env -f deploy/docker-compose.yml run --build --rm migrate pnpm -s db:migrate     # lists, asks, applies
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build
```

A plain `up` never applies a migration: the `migrate` service that starts first only says in its log what is waiting, and the others start
anyway. Deciding to change the database is left to a person at a terminal.

**How it knows what is waiting.** The repo lists every migration in `store/migrations/meta/_journal.json`. The database keeps one row per
migration applied, in the table `drizzle.__drizzle_migrations`. Those in the first list and not in the second are waiting. A new database has no
such table, so all of them are.

## What starts

A plain `up` starts the **core**: 13 services that need only the database, an OpenRouter key and the login settings. (Before them it runs `migrate` once, which looks at the database and exits.) The other 10 are in groups
(compose calls them profiles), and a group starts only when its name is in the line `COMPOSE_PROFILES` of `.env`.

| Group | Services | Needs |
|---|---|---|
| core (always) | `rss`, `hn`, `arxiv`, `wikinews`, `gmw`, `anthropic`, `swpc`, `gdelt`, `text`, `analyze`, `watch`, `api`, `report` | `DATABASE_URL`, `OPENROUTER_API_KEY`, the login settings |
| `reddit` | `reddit`, `signals`, `filter-shadow` | the Reddit keys |
| `twitter` | `twitter` | `RAPIDAPI_KEY` |
| `chan` | `chan` | no keys |
| `forums` | `forums` | no keys |
| `research` | `asks`, `research`, `novelty`, `places` | `OPENROUTER_API_KEY`; `BRAVE_KEY` for the web search |
| `db` | `db`: a Postgres, for someone who has no database ("Database", way A) | `POSTGRES_PASSWORD` |

```bash
# in .env
COMPOSE_PROFILES=reddit,twitter        # the core and two groups. No such line: the core alone
```

```bash
make deploy                                                                             # the core and the groups of that line
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build               # the same, by hand
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build chan          # one service, by its name, whatever its group
```

Give a group its keys before its name goes in that line: `reddit` and `twitter` stop with an error without theirs, and compose starts them again for ever.
Taking a name out of the line does not stop that group's containers: stop them by name (`make stop s=twitter`). Leave `db` out of the line: it starts
with `make db`, and so `make down` stops everything except the database of way A. `--profile '*' down` stops that one too (its data stays).

## Database (first time only)

This is step 3 of "First time". The system needs one Postgres database with two extensions, `vector` (pgvector) and `unaccent`. It is tested on
Postgres 18. The migrations create both extensions. The owner of a database may create `unaccent`; `vector` takes a superuser. The role of way A
is one. If yours is not, have an administrator run `CREATE EXTENSION vector;` in the database first: the migrations then go through.

The migrate command says which database it works on, lists what is waiting and asks before it applies anything. If a migration fails it says
why, and none of them is applied: fix the cause and run it again. What is in the database and how to
change it: [store/README.md](../store/README.md).

There are two ways to have one.

### A. The Postgres that comes with compose

The quickest: a container on the same server, with both extensions, that only the other services can reach.

1. **In `.env`**, a password and the address that uses it:
   ```bash
   POSTGRES_PASSWORD=<openssl rand -hex 24>
   DATABASE_URL=postgres://sentinel:<the same password>@db:5432/sentinel_monitor
   ```
2. **Start it,** and wait until `ps` says "healthy":
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml up -d db
   docker compose --env-file .env -f deploy/docker-compose.yml ps db
   ```
3. **Create the tables** (this builds the image the first time, which takes several minutes). It says that all the migrations are waiting and asks; answer `y`:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml run --build --rm migrate pnpm -s db:migrate
   ```

What to know about it:

- **The data is in a docker volume** (`sentinel_db-data`) on the server's disk. `down` keeps it; `down -v` deletes it.
- **Nothing backs it up.** A copy by hand: `docker compose --env-file .env -f deploy/docker-compose.yml exec db pg_dump -U sentinel sentinel_monitor | gzip > sentinel-$(date +%F).sql.gz`
- **The password is read once,** when the volume is first made. Changing `POSTGRES_PASSWORD` later does not change it.
- A plain `up` does not start it, and neither does `make`: start it by its name, as above. It restarts by itself with the server.

### B. A database of your own

Any Postgres that the server can reach and that offers the two extensions. On a managed cluster (the names here are DigitalOcean's):

1. **Create the cluster,** and a database named `sentinel_monitor` in it.
2. **Trusted sources:** add the server. Add your laptop too if you'll run the migrations from it.
3. **Connection pool:** create one for the app, in **transaction** mode. Its private (VPC) connection string is the `DATABASE_URL` in the server's `.env`, together with `DB_POOLER=true`.
4. **Create the tables.** Migrations use the cluster's **direct** connection string, not the pool's: put it in `.env` as `MIGRATE_DATABASE_URL`. Then, on the server (this builds the image the first time, which takes several minutes); it says that all the migrations are waiting and asks, answer `y`:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml run --build --rm migrate pnpm -s db:migrate
   ```
   Or from any machine that has the repo (after `pnpm install`) and can reach the cluster:
   ```bash
   DATABASE_URL=<direct connection string> pnpm db:migrate
   ```

Don't point any of this at a database that other tools use. Migrations create tables and views in the `public` schema.

### Then, for both

The migrate command applies every file of `store/migrations/`, in order, in one go. After a new version it applies only what is new ("Deploying a new version").

- **Fill the poll queues** (subreddits and Twitter accounts), with the same `DATABASE_URL`. Only for the `reddit` and `twitter` groups; the core does not need it:
  ```bash
  docker compose --env-file .env -f deploy/docker-compose.yml run --rm reddit pnpm -s collect:reddit:seed     # on the server
  docker compose --env-file .env -f deploy/docker-compose.yml run --rm twitter pnpm -s collect:twitter:seed
  pnpm collect:reddit:seed && pnpm collect:twitter:seed                                              # or from a machine with the repo
  ```
- **Check it:** run the three queries at the end of "Setting up a new database" in `store/README.md`. You should see the tables, a version of the `vector` extension, and one applied migration per file in `store/migrations/` (`ls store/migrations/*.sql | wc -l` counts them).

## Settings

**Global, needed by every service** :

| Variable | |
|---|---|
| `DATABASE_URL` | the Postgres connection string |
| `DB_POOLER` | `true` when `DATABASE_URL` points at DigitalOcean's connection pooler (transaction mode) |
| `MIGRATE_DATABASE_URL` | optional: the database's direct address, for the migrations, when `DATABASE_URL` is a connection pool's |
| `DB_POOL_MAX` | optional: connections per process, default 5 ("Connections" below) |

### Which service gets which settings

There is one `.env`, but not every service is handed all of it. A service that is tricked or broken into can only give away what it holds.

| Services | What they are given |
|---|---|
| the collectors: `rss`, `hn`, `arxiv`, `wikinews`, `gmw`, `anthropic`, `swpc`, `gdelt`, `chan`, `forums`, `text`, `reddit`, `twitter` | the database's address (`DATABASE_URL`, `DB_POOLER`, `DB_POOL_MAX`) and their own key: the Reddit keys for `reddit`, `RAPIDAPI_KEY` for `twitter`, `WIKIPEDIA_USER_AGENT` for `wikinews`. They read whatever the internet sends them, and hold no OpenRouter key and no login secret |
| the pages: `report` | `API_URL` and `BETTER_AUTH_URL`. No secret and no database |
| the analysis workers: `analyze`, `asks`, `research`, `places`, `novelty`, `filter-shadow`, `signals`, `watch` | the database's address and the settings the analysis reads (the OpenRouter key, `BRAVE_KEY`, the cap, the models, the switches, the filter's address and key); `watch` also its own and the Slack address. No login secret and no collector's key |
| `api` | the same settings of the analysis (it shows them, and runs the searches of the Research page) and the login's (`BETTER_AUTH_*`, `GOOGLE_*`). No collector's key |
| `migrate` | the database's addresses (`DATABASE_URL`, `MIGRATE_DATABASE_URL`) |
| the Postgres of way A: `db` | `POSTGRES_PASSWORD` |

The lists are in [docker-compose.yml](docker-compose.yml), under each service's `environment:` (the analysis' is `x-analysis-env`). A setting you add must be added there too, or
the service does not see it and keeps its default; a test (`test/compose-env.test.ts`) fails when the code reads one that is missing. `reddit` is given the keys `REDDIT_1_*` to `REDDIT_4_*`: a fifth key needs its five names added there.

**Why every command has `--env-file .env`:** compose looks for these names in the file it is told about, and by default it looks next to the compose
file, in `deploy/`, where there is none. A command without it stops at once and says so; nothing is started with settings missing. `make` adds it for you.

### Connections

Each service keeps a few connections to the database open while it works and closes them after 20 seconds of doing nothing. At most: 5 for
each of 14 services and 1 for each of 8 small collectors, so **up to 78 with everything running**, and 36 for the core alone. In practice
far fewer are open at once.

- **The Postgres that comes with compose** allows 100: nothing to do.
- **A managed database** allows a number that depends on its size, and the smallest plans allow about 20. Look it up before starting
  everything. If it is less than what you run can open, either put a **connection pool** in front (transaction mode, with `DB_POOLER=true`):
  the services then share the pool's connections, and a pool of 30 carries all 23 services. Or lower `DB_POOL_MAX` in `.env`.

When the limit is reached a service logs `too many clients` or `remaining connection slots are reserved` and tries again.

## Services

| Service | What | Needs, besides the global settings |
|---|---|---|
| `migrate` | Runs once, before every other service: says in its log which migrations are waiting, changes nothing, and exits ("Deploying a new version") | no keys |
| `reddit` | Reddit collector | Reddit script-app keys `REDDIT_1_*`, `REDDIT_2_*` (client id and secret, username, password, user agent) |
| `twitter` | Twitter collector (100k requests / 31 days; paces itself to last until the reset) | `RAPIDAPI_KEY`, subscribed to twitter-api45 |
| `rss` | RSS collector (`collect/news/rss`): 53 enabled RSS/Atom feeds, 18 of them Google Alerts | no keys: the feeds are public |
| `gdelt` | GDELT collector (`collect/news/gdelt`) | no keys: GDELT is public |
| `chan` | 4chan collector (`collect/chan`), two tiers in one process (one rate limiter): the live tier (every 2.5 minutes, new posts of live threads on /g/, /biz/, /his/, /k/, /int/, /news/ and /sci/) and the archive pass (every 30 minutes, each archived thread read once, forward only). | no keys: 4chan's JSON API is public |
| `forums` | Forums collector (`collect/forums`): the posts and comments of LessWrong and the EA Forum, every 30 minutes. | no keys: both forums' GraphQL is public |
| `swpc` | NOAA space weather collector (`collect/news/swpc`): the alerts, watches and warnings of services.swpc.noaa.gov, every 15 minutes | no keys: a public JSON file |
| `anthropic` | Anthropic collector (`collect/news/anthropic`): the news, research and engineering posts of anthropic.com, found through its sitemap, every 3 hours | no keys: a public site |
| `gmw` | GMW military news collector (`collect/news/gmw`): the front page of mil.gmw.cn (Guangming Daily, in Chinese) every 6 hours | no keys: a public web page |
| `wikinews` | Wikipedia current events collector (`collect/news/wikinews`): the events of the last 3 day pages, every 3 hours | no keys: the MediaWiki API is public. Optional `WIKIPEDIA_USER_AGENT`: Wikimedia asks API clients to say who they are |
| `arxiv` | arXiv collector (`collect/news/arxiv`): the papers of cs.AI, cs.LG, cs.CL, cs.CV and stat.ML not stored yet, every 30 minutes | no keys: arXiv's API is public |
| `hn` | Hacker News collector (`collect/news/hackernews`): stories with 10+ points, once an hour | no keys: Algolia's HN search is public |
| `text` | Article text service (`collect/news_text`): fetches the page of every news row that has only a snippet and stores its text. **The analysis waits for it:** a news row is not read until this service has looked at it | no keys |
| `analyze` | Analysis pipeline (`analyze/`). Calls the LLM, so it costs money | `OPENROUTER_API_KEY`; optional `ANALYSIS_DAILY_CAP_USD` (default 20), `BRAVE_KEY` (the daily report then searches the web for the original article behind a tweet or a Reddit post that names one: at most 100 searches a report, which Brave bills at about $5 per 1,000) and `ANALYSIS_CHAN=on` (4chan posts are analysed only with it; see [designs/analysis-chan.md](../docs/designs/analysis-chan.md)) |
| `asks` | Asks over a list of Twitter accounts and event lookups (`analyze/commands/asks.ts`): judges the tweets of an ask with a cheap model and writes one answer; for a lookup, searches the kept items' vectors and writes one answer. Calls the LLM, so it costs money, counted toward the same daily cap as `analyze`. | `OPENROUTER_API_KEY`, `ANALYSIS_DAILY_CAP_USD` (shared with `analyze`); optional `MODEL_ASK_FILTER`, `MODEL_ASK_SUMMARY`. Built without review (docs/status.md) |
| `places` | The places the kept items name below country level (`analyze/commands/places.ts`, [docs/designs/map-places.md](../docs/designs/map-places.md)): reads each item's title and summary, one call of the cheap model per 10 items (about $0.0001 an item), and stores them for the map's panel. Calls the LLM, so it costs money, counted toward the same daily cap as `analyze`. **Off unless `PLACES=on`** (it starts and waits). One instance only | `OPENROUTER_API_KEY`, `ANALYSIS_DAILY_CAP_USD`; `PLACES=on`; optional `PLACES_LOOKBACK_DAYS` (default 30), `MODEL_PLACES`. The first start works through the kept items of the last 30 days (a few dollars), then about $0.15 a day. The prompt is not graded yet (the design doc says how) |
| `research` | Deep research (`analyze/commands/research.ts`, [docs/designs/deep-research.md](../docs/designs/deep-research.md)): works on the runs started on the Research page. A worker of its own, apart from `asks`, because a run lasts minutes. Calls the LLM, so it costs money, counted toward the same daily cap as `analyze`; each run also has a cap, chosen by whoever starts it. | `OPENROUTER_API_KEY`, `ANALYSIS_DAILY_CAP_USD`; `BRAVE_KEY` for the web search (without it a run searches only what is stored); optional `MODEL_RESEARCH`, `MODEL_RESEARCH_SEARCH` |
| `novelty` | Possibly new (`analyze/commands/novelty.ts`, [docs/designs/new-kind.md](../docs/designs/new-kind.md)): embeds each kept item once and scores it against the items published before it, for Signals → Possibly new; the quick lookups search the same vectors. Calls the embedding model (cents), counted toward the same daily cap. **Off unless `NOVELTY=on`** (it starts and waits). One instance only | `OPENROUTER_API_KEY`, `ANALYSIS_DAILY_CAP_USD`; `NOVELTY=on`; optional `MODEL_EMBED` |
| `filter-shadow` | Shadow mode of the filter in front of stage 1 (`analyze/commands/comment-filter.ts`): scores the Reddit comments stage 1 judged with a small classifier and keeps the score in `filter_scores`; nothing is dropped. Off unless `FILTER_SHADOW=on`. **It needs a scoring service of your own: the classifier is not in this repo.** The team's runs on a GPU host outside it and costs GPU time, not OpenRouter credit. What the service must answer: a `POST` to `<FILTER_URL>/score` with `Authorization: Bearer <FILTER_KEY>` and `{"items": [{"post_title", "post_state", "comment"}]}`, answered with `{"model": "sentinel_v2", "scores": [...]}`, one number from 0 to 1 per item. Without one, leave it off: nothing else depends on it | `FILTER_SHADOW`, `FILTER_URL`, `FILTER_KEY`; optional `FILTER_SHADOW_PER_DAY` (default 100000) |
| `signals` | Early signals (`analyze/commands/signals.ts`): once a day, after 06:00 UTC, for each country with a tagged community and enough Reddit comments the day before, a model reads a sample of them and writes leads for the Countries page. Calls the LLM (about $1 a day), counted toward the same daily cap as `analyze`. Off unless `EARLY_SIGNALS=on`. | `OPENROUTER_API_KEY`, `ANALYSIS_DAILY_CAP_USD` (shared with `analyze`), `EARLY_SIGNALS`; optional `MODEL_SIGNALS` |
| `watch` | The watcher (`analyze/commands/watch.ts`): every 5 minutes checks the OpenRouter credit, that the analysis is still paying for calls and that each collector stores something, and says so in Slack when not. It only reads | `OPENROUTER_API_KEY`; `SLACK_WEBHOOK_URL` (without it the messages only go to its log); optional `WATCH_MIN_RUNWAY_DAYS`, `WATCH_LOW_CREDIT_USD`, `WATCH_SILENCE_MINUTES`, `WATCH_EXTRA` |
| `api` | Reading API (`api/`): what the reading pages show, from the database. **It hosts the login** (Better Auth: sign in with Google, the sessions) and checks every request: what a person may read or change depends on who they are, and someone who is not signed in gets only the four open pages (see "Login"). Not published: only `report` reaches it, at `http://api:3006` | the database (global settings) and the login settings below (`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_*`, `AUTH_*`). Without the secret it does not start |
| `report` | Reading pages (`frontend/`, `next start`): the Digest, the Map, Signals, Research and Settings, and the sign-in page. It has **no database and no secrets of its own**: it passes the browser's cookie to `api` and shows what comes back. Published on `127.0.0.1:3005` only, so it needs a reverse proxy for HTTPS (see "Login" below) | `API_URL` (compose sets it) and `BETTER_AUTH_URL`, the public address, to send people to the sign-in page. It is given nothing else |

The same worker also runs the filter **live** in front of stage 1 when `COMMENT_FILTER=on`: it then scores the comments waiting for stage 1 in batches (every `COMMENT_FILTER_EVERY_MINUTES`, default 15) and skips those below `COMMENT_FILTER_CUT` (default 0.01). It needs the same scoring service of your own. Put `COMMENT_FILTER=on` in the `.env` of **both** this worker and `analyze` (stage 1 waits for the score, at most `COMMENT_FILTER_HOLD_MINUTES`, default 120). Needs `FILTER_URL` and `FILTER_KEY`. Off by default.

## How to know it is working

- **What is running.** `make ps` (or `docker compose --env-file .env -f deploy/docker-compose.yml ps`). Every service says "Up"; `api` and `report` also say
  "(healthy)" once they answer. A service that says "Restarting" is failing at start: its last log lines say why (`make logs s=<service>`).
- **Whether items arrive and are analysed.** `make status`: the queue of each stage, what was spent in the last hour and day, the latest digests, and a warning for
  a collector that has stored nothing for too long.
- **What went wrong.** `make errors s=analyze` picks the failures out of a service's log. The logs worth reading first: `migrate` (is the database
  up to date), `analyze` (is it reading items), `api` (does the login complain).
- **Being told, without looking.** The `watch` service checks every 5 minutes that the OpenRouter credit is not running out, that the analysis is
  still paying for calls, and that each collector stores something. **It only speaks if you give it somewhere to speak:** put a Slack incoming
  webhook in `.env` as `SLACK_WEBHOOK_URL` and recreate it (`make deploy s=watch`). Without it the same messages go to its log and nobody is told.
  `WATCH_EXTRA=on` adds a check of each source on its own and that the daily and weekly reports are made.

Not covered by anything: nobody is told when a container keeps restarting, or when the server itself is down. For the second, use an outside
check of the site's address (any uptime service).

## Backups, and going back

**What there is to lose.** Everything the system has collected and written is in the database. The server holds nothing else that cannot be
made again, except `.env`: keep a copy of it somewhere safe, it is not in git.

**Backing up the database.**

- **The Postgres that comes with compose (way A): nothing backs it up unless you do.** A copy by hand, to a file on the server:
  ```bash
  docker compose --env-file .env -f deploy/docker-compose.yml exec -T db pg_dump -U sentinel -Fc sentinel_monitor > sentinel-$(date +%F).dump
  ```
  Run it from cron once a day and copy the file off the server: a backup on the same disk does not survive the disk. To put one back, into an
  **empty** database (stop the services first, `make down`, and start only `db`):
  ```bash
  docker compose --env-file .env -f deploy/docker-compose.yml exec -T db pg_restore -U sentinel -d sentinel_monitor --clean --if-exists < sentinel-2026-01-31.dump
  ```
- **A database of your own (way B):** a managed cluster normally backs itself up every day. Look up what yours keeps and for how long, and
  try a restore once, into a new cluster, before you need one. The `pg_dump` line above works against any Postgres, with its address in place
  of `exec -T db`.

**Going back to an earlier version.** A deploy has no "undo" button, but going back is the same as going forward:

```bash
git log --oneline -5              # find the commit that worked
git checkout <that commit>
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build     # not `make deploy`, which pulls the newest again
```

When the old version is right again, `git checkout main` and `make deploy` bring the newest back.

- **The database does not go back.** A migration that was applied stays applied; there is no "down". This is safe because migrations only add
  (a table, a column): the earlier code does not know the new things and ignores them. A migration that removes or renames something would
  break this, so the rule for writing one is in [store/README.md](../store/README.md): add first, remove in a later version.
- **Data that the newer version wrote stays too.** Going back does not un-collect or un-analyse anything.

## Login

**Four pages are open to anyone on the internet, with no account: the Digest, the Weekly, the Map and Possibly new.** Whoever can reach the
address can read the reports. Everything else (Browse, Research, the other tabs of Signals, Settings, and every change) needs a person who signed
in with Google ([Better Auth](https://better-auth.com)). There is no setting that closes the four pages: to keep the reports private, keep the
address private (a VPN, or a password in the reverse proxy).

The login lives in the
**API** (`api/auth/`): `api` keeps the sessions and the roles in our database (tables `auth_*`, migrations `0009_auth` and `0010_roles`), reads the cookie of
every request and decides what the person may do. `report` only passes the browser's requests and cookies on (`frontend/lib/forward.ts`), so it
needs no database and no secrets, and the API refuses anything but those four pages' data when it arrives without a valid cookie, even from inside the network.

**Anyone with a Google account whose address Google has verified can sign in**, as a **reader**. What a person can do after that is their **role**, and roles
live only in the database: there is nothing to list in `.env`.

| Role | Can open |
|---|---|
| not signed in | the same as a reader |
| `reader` | the Digest, the Weekly, the Map and Possibly new (the first tab of **Signals**) |
| `analyst` | also the other tabs of **Signals** (4chan and Countries) and **Research** (with Quick lookup, Tweet lists and Browse) |
| `admin` | everything: also **Settings**, under the initials at the end of the menu (the Twitter accounts and lists, the analysis) and **Users** (roles, bans) |

The menu shows only what the role opens; a page the role does not open sends the person to a page that says what is missing; and the API refuses the data
anyway (`api/auth/access.ts` is the one table of who may do what). An administrator changes roles, and bans people, in **Settings → Users**; a change takes effect at the
person's next click, a ban ends their sessions and they cannot sign in again until unbanned. Nobody can change or ban themselves, so there is always at least one
administrator left.

**The first administrator** is made on the command line, because nobody can use Settings → Users before there is one: the person signs in once with Google (that makes
their row), and then, with access to the database:

```bash
pnpm user:role you@example.com admin             # on your machine, against the database in your .env
docker compose --env-file .env -f deploy/docker-compose.yml run --rm api pnpm user:role you@example.com admin     # on the server
pnpm user:role                                   # no arguments: who has signed in, with their roles
```
It says which database it worked on. It is also the way back in if the last administrator is ever lost.

**What strangers can do:** with open sign-in anyone in the world can make an account, so **Browse** (the raw text of every collected item) and **Research** (which spends
LLM money) are for analysts and above, not for readers: be careful whom you promote, and ban abuse in Settings → Users. A reader sees what someone who is not signed in sees: the Digest, the Weekly, the Map and Possibly new.
A change made from a browser must come from `BETTER_AUTH_URL` (the `Origin` header), as a second lock besides the cookie's `SameSite=Lax`.

**A terminal can sign in too** (`pnpm tui login https://<the site>`, the terminal reader: `tui/README.md`), without a browser of its own, the way
`gh auth login` does: it shows a code, a person who is signed in opens `<BETTER_AUTH_URL>/device`, sees the same code and approves it, and the terminal
gets a session of that person, which it sends as `Authorization: Bearer <token>` (Better Auth's `deviceAuthorization` and `bearer` plugins, table
`auth_device_code`, migration `0032_auth_device_code`). It is the person's own session: their role holds, a ban ends it, and `pnpm tui logout` ends it.
For such a terminal `report` passes on the reads the reader makes (`/api/digests`, `/api/weekly-digests`, `/api/map`, `/api/possibly-new`, `/api/me`)
and the bearer token; without a cookie or a token `/api` still answers 401.

The settings, in the `.env` that `api` reads (all secrets or addresses, none about who):

| Variable | |
|---|---|
| `BETTER_AUTH_URL` | the address people use, with `https://`: `https://monitor.example.org`. The Google redirect, the cookies and the origin that may make changes depend on it. `report` needs it too (in the same `.env`) |
| `BETTER_AUTH_SECRET` | a secret for the session cookies: `openssl rand -base64 32`. Without it `api` does not start. Do not change it casually: everyone is signed out |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | the Google OAuth client, below |

**The Google client** (once, in the Google Cloud console, in the project of the organisation): *APIs & Services → OAuth consent screen*
(type *Internal* if the team is a Workspace, so only the domain can ever sign in), then *Credentials → Create credentials → OAuth client
ID → Web application*, with the authorised redirect URI `<BETTER_AUTH_URL>/api/auth/callback/google` (exactly that, with `https://`).

**The reverse proxy.** The pages listen on `127.0.0.1:3005`, so nobody outside the server reaches them until a proxy on the server passes requests
on and adds HTTPS. With nginx and a certificate from Let's Encrypt (certbot), on Ubuntu or Debian: point the domain's DNS at the server, open ports 80
and 443, then

```bash
sudo apt install nginx certbot python3-certbot-nginx
```

```nginx
# /etc/nginx/sites-available/sentinel
server {
    listen 80;
    server_name monitor.example.org;                    # the host of BETTER_AUTH_URL

    location / {
        proxy_pass http://127.0.0.1:3005;
        proxy_set_header Host $host;                    # the address people use, not 127.0.0.1
        proxy_set_header X-Forwarded-Proto $scheme;     # http or https
        proxy_set_header X-Forwarded-For $remote_addr;  # the visitor's address, for the login's rate limit
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/sentinel /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d monitor.example.org     # gets the certificate, adds the HTTPS part to the file above, and renews it by itself
```

The three `proxy_set_header` lines matter. Without `Host` and `X-Forwarded-Proto` the login redirects to the wrong place. `X-Forwarded-For` is set
to `$remote_addr`, not to `$proxy_add_x_forwarded_for`: that one keeps whatever address the visitor claims and puts it first, and the limit on how
often one address may call the login counts by the first.

**Check the login**, once the proxy and the Google client are in place. Open the address: the Digest shows without signing in, and the menu says
"Sign in"; `/browse` must send you to the sign-in page. Sign in with your Google account: you are a reader, and the menu shows the Digest, the Map and
Signals. Make yourself the first administrator (`pnpm user:role`, above) and reload: the menu now shows Research as well, and Settings under your
initials. Sign in with a second Google account: it is a reader; make it an analyst in Settings → Users and reload. The log of `api`
(`docker compose --env-file .env -f deploy/docker-compose.yml logs api`) must not complain about `BETTER_AUTH_URL`.

**On a developer's machine** the login is on too: under `pnpm api:dev` and `pnpm frontend:dev` everything but the four open pages needs you signed in, like the server. Put the login settings
(above) in your own `.env`, with `BETTER_AUTH_URL=http://localhost:3005` and the redirect URI `http://localhost:3005/api/auth/callback/google` in the
Google client. To work without signing in, say so explicitly: `AUTH_MODE=off pnpm api:dev` and `AUTH_MODE=off pnpm frontend:dev`. It needs
`NODE_ENV=development` as well, which both dev commands set, so an `AUTH_MODE=off` left in a server's `.env` changes nothing.

**Not done:** the analysis workers are all handed the same settings, the OpenRouter key included, not each one only what it uses ("Which service gets which settings"). Nothing in the app records who changed what. Roles cannot be given per page or per source, only the three above, and a person cannot be given a role before they sign in.

## Commands

`make` (no arguments), run from the repo folder, lists shortcuts for everything below: `make deploy s=analyze`, `make logs s=analyze`, `make status` (how analysis is going: the queue, the spend, the latest digests), `make errors`, `make load`, `make report`. It needs `make` (`sudo apt install make`). The raw commands are in this table.

| To… | Run |
|---|---|
| deploy a new version | `make deploy` ("Deploying a new version") |
| see which migrations are waiting, and apply them | `make migrate`, or `docker compose --env-file .env -f deploy/docker-compose.yml run --build --rm migrate pnpm -s db:migrate` |
| start only one service | `docker compose --env-file .env -f deploy/docker-compose.yml up -d --build gdelt` (any service name; `report` needs `api` too: `… up -d --build api report`) |
| see what's running | `docker compose --env-file .env -f deploy/docker-compose.yml ps` |
| follow logs | `docker compose --env-file .env -f deploy/docker-compose.yml logs -f analyze` (any service name) |
| restart one service | `docker compose --env-file .env -f deploy/docker-compose.yml restart rss` |
| stop one service | `docker compose --env-file .env -f deploy/docker-compose.yml stop analyze` |
| stop everything | `docker compose --env-file .env -f deploy/docker-compose.yml --profile '*' down` (ours only: the compose project is `sentinel`). Without `--profile '*'` only the core stops |
