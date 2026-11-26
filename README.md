# sentinel-monitor

Sentinel's data collection and analysis in one repo. It collects what is said on Reddit, Twitter, 4chan and in the news, and turns it into a **daily and a weekly report for analysts**, read across all sources together instead of one source at a time.

It replaces [usul](https://github.com/jcl80/usul) and keeps its core idea: **collection and analysis are separate layers that only talk to each other through the database.** What it changes:

| usul | sentinel-monitor |
|---|---|
| One generic table with comma-separated topics, JSONB blobs and no per-item labels | A typed table per source, each indexed for its own shape and volume; one view reads across all of them |
| Pipelines are one-off scripts with prompts written inline, run by hand or cron | One pipeline that works item by item, prompts kept as versioned files, every LLM call and its cost recorded |
| Each pipeline writes an opaque JSON report | Labels, scores, places and reports are stored as rows you can query and re-run |

**Where things stand:** it is built and live. [docs/status.md](docs/status.md) says what runs where, what is waiting, and the open items by priority. Read it first.

## How it fits together

```
 collect/                  store/                    analyze/                api/  →  frontend/
┌─────────────┐        ┌────────────────┐       ┌────────────────────┐     ┌───────────────┐
│ reddit      │───────▶│ one table per  │       │ enqueue            │     │ Express API   │
│ twitter     │───────▶│ source, plus   │◀─────▶│ stage 1  (cheap)   │────▶│ and the Next  │
│ chan (4chan)│───────▶│ analyzable_    │       │ stage 2  (full text│     │ reading pages │
│ news (8)    │───────▶│ items: the     │       │ daily report 06:00 │     │ (login, daily,│
│ article text│        │ state of every │       │ weekly report      │     │ weekly, map…) │
└─────────────┘        │ item           │       └────────────────────┘     └───────────────┘
                       └────────────────┘
```

**Rules:**
1. **Collectors only collect.** They save everything they fetch, make no LLM calls and drop nothing for being irrelevant, so a better prompt can be re-run over old data. See the [collector guide](collect/README.md#adding-a-collector).
2. **The database is the contract.** Layers never call each other; they read from and write to Postgres.
3. **The item is the unit of analysis.** Each item has one row in `analyzable_items` with its state, the output of each stage and the lease of the worker that holds it. A stage writes a state and the next stage's workers look for it, so a crash loses nothing. See [analysis-pipeline.md](docs/designs/analysis-pipeline.md).
4. **Every LLM call is recorded** with its stage and cost, and the daily cap (`ANALYSIS_DAILY_CAP_USD`) is the sum of those rows.
5. **New code is TypeScript.** There is no Go left in the repo.

## Repo layout

```
collect/       one folder per family of tables: reddit/, twitter/, chan/, news/ (rss, gdelt, hackernews,
               arxiv, wikinews, gmw, anthropic, swpc), news_text/ (fetches the page of news rows that have a snippet)
store/         the database: schema/ (TypeScript, the definition of now), migrations/ (generated SQL)
analyze/       the pipeline (steps/, lib/), versioned prompts/, and the commands for reports by hand
api/           reading API (Express): digests, map, countries, items, research, Twitter settings and asks, login
frontend/      Next.js reading pages (its own package in the pnpm workspace)
deploy/        docker compose, Dockerfile, the server guide
docs/          status, designs, runbook, postmortems
test/          the fake LLM and helpers shared by the tests
```

## Running it

```bash
pnpm install
pnpm test:db            # a throwaway Postgres for the integration tests
pnpm test               # unit tests (pnpm test:integration, pnpm test:all)
pnpm typecheck && pnpm lint
```

Collectors, the pipeline and the API are `pnpm collect:*`, `pnpm analyze` and `pnpm api:dev`; the reading pages are `pnpm frontend:dev`. They need a `.env` (see `.env.example`). **Never run them against `defaultdb`**, the old cluster's live database that other tools still use. On the server everything runs from `deploy/docker-compose.yml`; see [deploy/README.md](deploy/README.md).

## Where to read next

| To… | Read |
|---|---|
| Know what is live and what is open | [docs/status.md](docs/status.md) |
| Find a design or a diagram | [docs/README.md](docs/README.md) |
| Add a source | [collect/README.md](collect/README.md) and [collect/new-collector-checklist.md](collect/new-collector-checklist.md) |
| Change the database | [store/README.md](store/README.md) |
| Run or tune the analysis, make a report by hand | [analyze/README.md](analyze/README.md) |
| Set up or deploy the server | [deploy/README.md](deploy/README.md) and [docs/deploy-runbook.md](docs/deploy-runbook.md) |
