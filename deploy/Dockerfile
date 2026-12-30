# One image for every component; each compose service picks its command.
# Two stages: `app` is everything the collectors, analysis and the API need; `report` adds the built reading pages (the
# Next.js build takes minutes on a busy server and only the `report` service uses it).
FROM node:24-slim AS app
ENV NEXT_TELEMETRY_DISABLED=1
# lynx: the article text service's second reader (collect/news_text/lynx.ts); poppler-utils: pdftotext, for the PDFs research reads (analyze/lib/read-page.ts)
RUN apt-get update && apt-get install -y --no-install-recommends lynx poppler-utils && rm -rf /var/lib/apt/lists/*
RUN corepack enable && mkdir /app && chown node:node /app
# Nothing runs as root from here on: the install, the build and every service run as `node`, the ordinary user the image comes with.
# A service that is broken into then cannot change the system inside its container. The files are copied as that user, so it can
# still write where it needs to (pnpm's and Next's caches).
USER node
RUN corepack prepare pnpm@10.12.4 --activate
WORKDIR /app
# The workspace manifests first, so the install layer is cached until a dependency changes.
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chown=node:node frontend/package.json frontend/
RUN pnpm install --frozen-lockfile
COPY --chown=node:node . .

FROM app AS report
RUN pnpm frontend:build
