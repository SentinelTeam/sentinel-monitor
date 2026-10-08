# One image for every component; each compose service picks its command.
FROM node:24-slim
ENV NEXT_TELEMETRY_DISABLED=1
# lynx: the article text service's second reader (collect/news_text/lynx.ts)
RUN apt-get update && apt-get install -y --no-install-recommends lynx && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.12.4 --activate
WORKDIR /app
# The workspace manifests first, so the install layer is cached until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json frontend/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm frontend:build
