# Deploying to a server

Everything runs with Docker Compose (`infra/docker-compose.yml`) on the DigitalOcean droplet **`reddit-monitoring`** (`134.199.211.6`, user `admin`, NYC3):

| Service | What | Schedule |
|---|---|---|
| `reddit` | Reddit collector | always on |
| `twitter` | Twitter collector, on its own RapidAPI key (100k requests / 31 days; paces itself to last until the reset) | always on |
| `news` | News collector (`collect/traditional-news/rss`) | every 30 min |
| `gdelt` | GDELT collector (`collect/traditional-news/gdelt`) | every 15 min |
| `analyze` | Analysis pipeline (`analyze/`). Calls the LLM, so it costs money | every 15 min, and again right away while items are waiting |
| `api` | Reading API (`api/`): reports and story pages as JSON. **Mock data for now** (the week ending 2026-10-05, `api/mock/source.ts`) until it reads the database. Not published: only `report` reaches it, at `http://api:3006` | always on |
| `report` | Reading pages (`frontend/`, `next start`): Daily, Weekly and story pages, with their data from `api`. Published on `127.0.0.1:3005` only | always on, reachable from outside only through the proxy |

All of them share one image (`infra/Dockerfile`), built on the server. Secrets live only in `~/Projects/sentinel-monitor/.env` on the server.

**The server is shared.** It also runs usul (`~/Projects/usul`), the old reddit tool's report daemons (`~/Projects/reddit/daemons`) and portainer, and its nginx (with certbot) serves `usul.jorgecambra.com` and `portainer.jorgecambra.com`. Our containers are the ones named `sentinel-<service>-1`. The old reddit tool's containers are also called `sentinel-…-daemon`; leave them alone. `admin` is in the `docker` group, but `sudo` needs a password.

## One-time setup

### 1. DigitalOcean (in the control panel)

1. **Database → Trusted sources:** add the droplet `reddit-monitoring`.
2. **Database → Connection pools → Create:** database `sentinel_monitor`, mode **Transaction**, size 10. Copy its **VPC (private network)** connection string. The server connects through it.
3. **DNS:** an `A` record for the reading pages' name, pointing at `134.199.211.6`.

### 2. Server

Create `~/Projects/sentinel-monitor/.env`, starting from the laptop's `.env`, with these differences:

```bash
DATABASE_URL=<the pool's VPC connection string>
DB_POOLER=true
```

### 3. Switch over

1. Make sure nothing runs on the laptop (`tmux ls`; as of 2026-10-04 23:07 UTC the laptop runners are already stopped). Two analysis loops must never process the same window.
2. Make analysis start at deployment time, not from the old backlog. Run this once in `sentinel_monitor`, for example in DBeaver; otherwise the first run continues from the last finished run's watermark:
   ```sql
   INSERT INTO runs (pipeline, window_start, window_end, status, finished_at)
   VALUES ('analysis', now(), now(), 'done', now());
   ```
3. Deploy, on the server. The first time, clone the repo and create the `.env` (step 2) inside it; after that it is a pull:
   ```bash
   ssh admin@134.199.211.6
   git clone <repo-url> ~/Projects/sentinel-monitor   # first time only; the server needs read access to the repo
   cd ~/Projects/sentinel-monitor
   git pull
   docker compose -f infra/docker-compose.yml up -d --build
   ```

## Day to day

| To… | Run |
|---|---|
| deploy a new version | on the server: `git pull`, then `docker compose -f infra/docker-compose.yml up -d --build` |
| see what's running | `ssh admin@134.199.211.6 'cd Projects/sentinel-monitor && docker compose -f infra/docker-compose.yml ps'` |
| follow logs | `… docker compose -f infra/docker-compose.yml logs -f reddit` (or `twitter`, `news`, `gdelt`, `analyze`, `api`, `report`) |
| restart one service | `… docker compose -f infra/docker-compose.yml restart news` |
| stop everything | `… docker compose -f infra/docker-compose.yml down` (ours only: the compose project is `sentinel`) |

`git pull` updates the code, `.env` stays untouched (it is not in git), and `up -d --build` rebuilds the image and restarts what changed. Logs are capped at 5 × 10 MB per service.

## Not done yet

- A package anyone can run with their own database (`docker compose up` from a clone: bundled Postgres, migrations and seeds on start, prebuilt image). Needs the migration baseline first (status.md).
- Alerts when a collector stalls or spending jumps.
- A database user per component (everything still connects as the admin user).
- Smaller image (it ships the development tools the scripts run with).
