# Deploying to a server

Everything runs on one DigitalOcean droplet with Docker Compose (`infra/docker-compose.yml`):

| Service | What | Schedule |
|---|---|---|
| `reddit` | Reddit collector | always on |
| `jobs` | News collector, analysis pipeline, daily digest (`infra/jobs.ts`) | news every 30 min · analysis every 15 min (back to back while catching up) · digest 06:00 UTC |
| `report` | Digest page (`next start`) | always on, only reachable through caddy |
| `caddy` | HTTPS (automatic certificates) and a shared login | always on |
| `twitter` | Twitter collector, on its own RapidAPI key (100k requests / 31 days; paces itself to last until the reset) | always on |

All of them share one image (`infra/Dockerfile`). Secrets live only in `/opt/sentinel-monitor/.env` on the server.

## One-time setup

### 1. DigitalOcean (in the control panel)

1. **Droplet:** Ubuntu 24.04 LTS · region **NYC3** (same as the database) · Basic, 2 GB / 1 vCPU · the **same VPC as the database cluster** · SSH key: the contents of `~/.ssh/id_ed25519.pub`.
2. **Database → Trusted sources:** add the droplet.
3. **Database → Connection pools → Create:** database `sentinel_monitor`, mode **Transaction**, size 10. Copy its **VPC (private network)** connection string. The server connects through it.
4. **DNS:** an `A` record, for example `digest.<your-domain>`, pointing at the droplet's public IP.

### 2. Server

```bash
ssh root@<droplet-ip>
curl -fsSL https://get.docker.com | sh          # Docker + Compose
mkdir -p /opt/sentinel-monitor
```

Create `/opt/sentinel-monitor/.env`, starting from the laptop's `.env`, with these differences:

```bash
DATABASE_URL=<the pool's VPC connection string>
DB_POOLER=true
REPORT_DOMAIN=digest.<your-domain>
REPORT_USER=sentinel
REPORT_PASSWORD_HASH=<hash, see below>
```

Password hash for the login: `docker run --rm caddy:2 caddy hash-password --plaintext '<password>'`. **Write every `$` in the hash as `$$`** in `.env`; otherwise Docker Compose treats `$...` as a variable.

### 3. Switch over

1. Make sure nothing runs on the laptop (`tmux ls`; as of 2026-10-04 23:07 UTC the laptop runners are already stopped). Two analysis loops must never process the same window.
2. Make analysis start at deployment time, not from the old backlog. Run this once in `sentinel_monitor`, for example in DBeaver; otherwise the first run continues from the last finished run's watermark:
   ```sql
   INSERT INTO runs (pipeline, window_start, window_end, status, finished_at)
   VALUES ('analysis', now(), now(), 'done', now());
   ```
3. Deploy, from the repo root on the laptop:
   ```bash
   infra/deploy.sh root@<droplet-ip>
   ```

## Day to day

| To… | Run |
|---|---|
| deploy a new version | `infra/deploy.sh root@<droplet-ip>` |
| see what's running | `ssh root@<ip> 'cd /opt/sentinel-monitor && docker compose -f infra/docker-compose.yml ps'` |
| follow logs | `… docker compose -f infra/docker-compose.yml logs -f reddit` (or `jobs`, `report`, `caddy`) |
| restart one service | `… docker compose -f infra/docker-compose.yml restart jobs` |
| stop everything | `… docker compose -f infra/docker-compose.yml down` |

`deploy.sh` copies the repo with rsync (no Git credentials on the server), keeps the server's `.env`, rebuilds the image and restarts what changed. Logs are capped at 5 × 10 MB per service.

## Not done yet

- Alerts when a collector stalls or spending jumps.
- A database user per component (everything still connects as the admin user).
- Smaller image (it ships the development tools the scripts run with).
