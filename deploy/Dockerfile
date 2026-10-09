# One image for every component; each compose service picks its command.
# Two stages: `app` is everything the collectors, analysis and the API need; `report` adds the built reading pages (the
# Next.js build takes minutes on a busy server and only the `report` service uses it).
FROM node:24-slim AS app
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

FROM app AS report
RUN pnpm frontend:build
