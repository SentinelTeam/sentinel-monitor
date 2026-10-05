#!/usr/bin/env bash
# Copy the repo to the server and (re)start everything. Usage: infra/deploy.sh admin@<server-ip>
# Goes to ~/Projects/sentinel-monitor of that user. The server keeps its own .env; it is never copied or deleted.
set -euo pipefail
HOST="${1:?usage: infra/deploy.sh user@host}"
DIR=Projects/sentinel-monitor # relative to the remote user's home
cd "$(dirname "$0")/.."
ssh "$HOST" "mkdir -p $DIR"
rsync -az --delete \
  --exclude node_modules --exclude .git --exclude .env --exclude logs --exclude frontend/.next --exclude .claude \
  ./ "$HOST:$DIR/"
ssh "$HOST" "cd $DIR && docker compose -f infra/docker-compose.yml up -d --build && docker compose -f infra/docker-compose.yml ps"
