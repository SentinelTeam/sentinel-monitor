# Deploying Sentinel Monitor

Guide to run Sentinel Monitor in production. For an intro see [root README](../README.md).

## Prerequisites

> [!NOTE]
> This guide uses `make`, from the repo folder. Each command calls `docker compose` with two flags, `--env-file .env` (to load the settings, in the repo root) and `-f deploy/docker-compose.yml` (the compose file, in `deploy/`). 

To run it:

- **A Linux server with Docker, git and `make`.**
  - To install Docker: `curl -fsSL https://get.docker.com | sh` installs it with the compose plugin.
  - To install make: `apt install make`
  - To install git: `apt install git`
- **A Postgres database** with the `vector` and `unaccent` extensions: see [Database](#database).
- **An OpenRouter key.** The analysis reads every item with a model and spends up to `ANALYSIS_DAILY_CAP_USD` a day (default 20).

<!-- TODO after the droplet run: how much memory and disk the server needs. -->

## Quick start

1. **Clone the repository and create `.env`.**
   ```bash
   git clone https://github.com/SentinelTeam/sentinel-monitor.git
   cd sentinel-monitor
   cp .env.example .env
   ```
2. **Fill in `.env`.** Minimal setup:
   ```bash
   DATABASE_URL=postgres://user:password@host:5432/sentinel_monitor   # your Postgres: see Database
   OPENROUTER_API_KEY=                                                # your OpenRouter key
   BETTER_AUTH_SECRET=                                                # openssl rand -base64 32
   BETTER_AUTH_URL=https://monitor.example.org                        # the address people will use
   ```
   They are the four uncommented lines at the top of the file. Everything else can stay as it is.
3. **No database of your own?** Set these two lines in `.env`:
   ```bash
   POSTGRES_PASSWORD=<openssl rand -hex 24>
   DATABASE_URL=postgres://sentinel:<the same password>@db:5432/sentinel_monitor
   ```
   Then start the bundled Postgres:
   ```bash
   make db
   ```
4. **Start it.**
   ```bash
   make deploy
   ```
   It builds the image (several minutes the first time), lists the tables it is about to create and asks before it does, then starts the services. `make ps` should show 13 of them, all "Up".
5. **Wait for the first digest.** Items arrive within minutes and are analysed as they come (`make logs s=analyze`). The daily report is made after 06:00 UTC. To make one now from what there is: `make report`.

To collect from more sources, turn on the ones you have keys for: [Optional profiles](#optional-profiles).

## Database

Sentinel Monitor needs one Postgres database with the `vector` (pgvector) and `unaccent` extensions. It is tested on Postgres 18.

The migrations create both extensions. Creating `vector` requires a superuser.

### Bundled Postgres

Set these two lines in `.env`:

```bash
POSTGRES_PASSWORD=<openssl rand -hex 24>
DATABASE_URL=postgres://sentinel:<the same password>@db:5432/sentinel_monitor
```

Then start it:

```bash
make db
```

Backups are left to you: nothing backs this database up. Its data is in the Docker volume `sentinel_db-data`. Our own setup uses a managed Postgres on DigitalOcean, with its automated backups enabled.

### Your own Postgres

Set its connection string in `.env`:

```bash
DATABASE_URL=postgres://user:password@host:5432/sentinel_monitor
```

If that address is a connection pool in transaction mode (PgBouncer), also set:

```bash
DB_POOLER=true
MIGRATE_DATABASE_URL=<the direct connection string>   # used for the migrations
```

## Optional profiles

`make deploy` starts the core: 13 services. The other 11 are in profiles, and a profile starts only when its name is in `COMPOSE_PROFILES`.

| Profile | Services | Needs |
|---|---|---|
| `reddit` | `reddit`, `signals`, `filter-shadow` | `REDDIT_1_*` |
| `twitter` | `twitter` | `RAPIDAPI_KEY` |
| `chan` | `chan` | no keys |
| `forums` | `forums` | no keys |
| `research` | `asks`, `research`, `novelty`, `places` | `BRAVE_KEY` for the web search (optional) |
| `mcp` | `mcp` | `MCP_PUBLIC_HOST`, `MCP_SECRET` and a reverse proxy ([MCP server](#mcp-server)) |

To turn a profile on:

1. Set the keys it needs in `.env`.
2. Add its name to `COMPOSE_PROFILES` in `.env`:
   ```bash
   COMPOSE_PROFILES=reddit,twitter
   ```
3. For `reddit` and `twitter` only, fill the list of subreddits or accounts to collect from, once:
   ```bash
   docker compose --env-file .env -f deploy/docker-compose.yml run --rm reddit pnpm -s collect:reddit:seed
   docker compose --env-file .env -f deploy/docker-compose.yml run --rm twitter pnpm -s collect:twitter:seed
   ```
4. Run `make deploy`.

## Configuration

Every setting is a line in `.env`. [.env.example](../.env.example) lists them all, each with a comment.

To apply a change, edit `.env` and run:

```bash
make deploy
```

It recreates the services whose settings changed.

### Which service gets which settings

Compose hands each service only part of `.env`, so a compromised collector can leak only what it holds.

| Services | Receive |
|---|---|
| The collectors: `rss`, `hn`, `arxiv`, `wikinews`, `gmw`, `anthropic`, `alignment`, `swpc`, `gdelt`, `chan`, `forums`, `text`, `reddit`, `twitter` | the database settings and their own keys |
| `report` | `API_URL` and `BETTER_AUTH_URL` |
| The analysis workers | the database settings and the analysis settings |
| `api` | the database settings, the analysis settings and the login settings |
| `mcp` | the database settings, the analysis settings and its own (`MCP_*`) |
| `migrate` | the database settings |
| `db` | `POSTGRES_PASSWORD` |

The lists are the `environment:` blocks in [docker-compose.yml](docker-compose.yml). A new setting must be added there too, or the service does not receive it.

### Database connections

A service opens at most 5 connections (`DB_POOL_MAX`), and the eight smallest collectors 1 each. The core can open up to 36, and every profile together up to 80.

The bundled Postgres allows 100. On a database that allows fewer, lower `DB_POOL_MAX` or put a connection pool in front of it ([Your own Postgres](#your-own-postgres)).

## Reverse proxy and login

> [!IMPORTANT]
> Four pages are public: the Digest, the Weekly, the Map and Possibly new. Anyone who can reach the address can read them without an account, and no setting closes them. To keep them private, keep the address private (a VPN, or a password in the proxy).

Everything else needs a Google sign-in.

### 1. Reverse proxy

The pages listen on `127.0.0.1:3005` only. A reverse proxy on the server adds HTTPS and passes requests on. With nginx and a certificate from Let's Encrypt, on Ubuntu or Debian: point the domain's DNS at the server, open ports 80 and 443, then:

```bash
apt install nginx certbot python3-certbot-nginx
```

```nginx
# /etc/nginx/sites-available/sentinel
server {
    listen 80;
    server_name monitor.example.org;

    location / {
        proxy_pass http://127.0.0.1:3005;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

```bash
ln -s /etc/nginx/sites-available/sentinel /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d monitor.example.org
```

Set `X-Forwarded-For` to `$remote_addr`, not to `$proxy_add_x_forwarded_for`: the login limits how often one address may call it, and the second form lets a visitor claim any address.

### 2. Google sign-in

1. In the Google Cloud console, open **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
2. Add the authorised redirect URI `https://monitor.example.org/api/auth/callback/google`.
3. Set these lines in `.env`:
   ```bash
   BETTER_AUTH_URL=https://monitor.example.org
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   ```
4. Run `make deploy`.

Anyone with a Google account can sign in, as a `reader`.

### 3. First administrator

Sign in once, then give yourself the `admin` role:

```bash
docker compose --env-file .env -f deploy/docker-compose.yml run --rm api pnpm user:role you@example.com admin
```

After that, roles are changed on the site, in **Settings → Users**.

| Role | Can open |
|---|---|
| not signed in, or `reader` | the Digest, the Weekly, the Map and Possibly new |
| `analyst` | also the rest of Signals, and Research |
| `admin` | everything, including Settings and Users |

## MCP server

Optional. The service `mcp` lets an outside assistant (Claude's Research, Claude Code) search what was collected, read-only. What it offers is in [mcp/README.md](../mcp/README.md).

> [!IMPORTANT]
> It has no sign-in. Its address contains a secret, and whoever has the address can search the collection. Give the address only to people who may read everything collected, and never write it in a public place.

1. Point a host name (for example `mcp.example.org`) at the server.
2. Set in `.env`:
   ```bash
   MCP_PUBLIC_HOST=mcp.example.org
   MCP_SECRET=<the output of: openssl rand -hex 32>
   ```
   and add `mcp` to `COMPOSE_PROFILES`.
3. Add the host name to the reverse proxy. It passes on the MCP path only, and keeps that path out of its log, because the path holds the secret:
   ```nginx
   # /etc/nginx/sites-available/sentinel-mcp
   server {
       listen 80;
       server_name mcp.example.org;

       location /mcp/ {
           access_log off;
           proxy_pass http://127.0.0.1:3007;
           proxy_set_header Host $host;
           proxy_read_timeout 240s;
           proxy_buffering off;
       }
       location / { return 404; }
   }
   ```
   ```bash
   ln -s /etc/nginx/sites-available/sentinel-mcp /etc/nginx/sites-enabled/
   nginx -t && systemctl reload nginx
   certbot --nginx -d mcp.example.org
   ```
4. Run `make deploy s=mcp`.
5. Check it from any machine. A wrong secret gets `404`; the right one lists four tools:
   ```bash
   npx @modelcontextprotocol/inspector --cli https://mcp.example.org/mcp/<MCP_SECRET> --transport http --method tools/list
   ```
6. In Claude: Settings → Connectors → Add custom connector, and paste `https://mcp.example.org/mcp/<MCP_SECRET>`. Leave the OAuth fields empty.

To lock out everyone who has the address, change `MCP_SECRET` and run `make deploy s=mcp`. Each person then adds the connector again with the new address.

## Upgrading

```bash
make deploy
```

It pulls the new code, builds the image and restarts the services. If the new version changes the database, it lists the migrations that are waiting and asks before it restarts anything:

```
Apply them now? [y/N]
```

- **`y`** applies them, then restarts the services. If a migration fails, none is applied and the deploy stops: the services keep running the old version.
- **`N`** restarts the services without applying them. Whatever needs the new tables fails until you run `make migrate`.

To upgrade one service only:

```bash
make deploy s=analyze
```

## Monitoring

| To see | Run |
|---|---|
| What is running | `make ps`. Every service should be "Up", and `api` and `report` also "(healthy)" |
| How the analysis is going | `make status`: the queue, the spend, the latest digests, and each collector's last item |
| A service's logs | `make logs s=analyze` |
| Only the errors in them | `make errors s=analyze` |

### Alerts

The `watch` service checks every 5 minutes that the OpenRouter credit is not running out, that the analysis is still making paid calls, and that each collector you run is storing items.

To be told in Slack, set an incoming webhook in `.env` and run `make deploy`:

```bash
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
```

Without it, the alerts go only to the log of `watch`.

Nothing alerts you when a container keeps restarting or when the server is down. For the second, point an external uptime check at your address.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `make deploy` ends with `container sentinel-api-1 is unhealthy` | `BETTER_AUTH_SECRET` is empty: the API does not start without it. Set it in `.env` and run `make deploy` again |
| Items arrive but nothing is analysed | `OPENROUTER_API_KEY` is empty (`make logs s=analyze` says so), or the spend has reached `ANALYSIS_DAILY_CAP_USD` (`make status` shows it) |
| A `docker compose` command stops and asks for `--env-file .env` | It was typed without that flag, or from outside the repo folder. Use `make` |
| A migration fails with `permission denied to create extension "vector"` | Your database role is not a superuser. Have an administrator run `CREATE EXTENSION vector;` in the database, then run `make migrate` |
| `too many clients` or `remaining connection slots are reserved` | The database's connection limit is reached. See [Database connections](#database-connections) |
| Errors about missing tables after an upgrade | The migrations were not applied. Run `make migrate` |
| A setting in `.env` seems to be ignored | It is not in that service's `environment:` list in [docker-compose.yml](docker-compose.yml), or the service was not recreated: run `make deploy` |
