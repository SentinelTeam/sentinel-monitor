# sentinel-monitor

A single repo for Sentinel's data collection and analysis tools. It is also where the **unified cross-source digest** lives: a daily report for internal analysts that looks at Reddit, Twitter, traditional news, and (later) 4chan *together*, instead of one source at a time.

sentinel-monitor replaces [usul](https://github.com/jcl80/usul). It keeps usul's core idea: **collection and analysis are separate layers that only talk to each other through the database**. It changes the parts of usul that didn't work:

| usul | sentinel-monitor |
|---|---|
| One generic table (`sources0x002`) with comma-separated topics, JSONB blobs, and no per-item labels | **A typed table per source**, each indexed for its own shape and volume. A view lets queries read across all of them |
| Pipelines are one-off scripts with prompts written inline, run by hand or cron | Shared pipeline stages, prompts kept as versioned files, and scheduled runs recorded in `runs` |
| Each pipeline writes an opaque JSON report | Labels, clusters, and digests are stored as rows you can query and re-run |

> **Status:** planning. Nothing below is built yet unless it says otherwise.

---

## Architecture

```
  collect/                  store/                         analyze/                    report/
 ┌──────────────────┐   ┌──────────────────────────┐   ┌───────────────────┐       ┌──────────────┐
 │ reddit           │──▶│ reddit_posts             │   │ filter (relevance)│       │ digest web   │
 │                  │──▶│ reddit_comments          │   │ embed             │──────▶│ app (Next.js)│
 │ twitter          │──▶│ tweets                   ├──▶│ cluster (x-source)│       │              │
 │ traditional-news │──▶│ news_articles            │   │ summarize         │       └──────────────┘
 │ 4chan*           │   │   └─ analyzable_items    │◀──│ digest            │
 └──────────────────┘   │      (view, UNION ALL)   │   └───────────────────┘
                        │ runs, item_labels,       │
                        │ clusters, digests        │
                        └──────────────────────────┘
```

**Rules:**
1. **Collectors only collect.** They save everything they fetch ("gather everything, filter later"). They make no LLM calls and drop nothing for being irrelevant, so a better prompt can be re-run over old data later. See the [collector contract](collect/README.md#the-collector-contract).
2. **The store is the contract.** Layers never call each other directly; they read from and write to Postgres.
3. **Analysis is cross-source by default.** Pipelines read `analyzable_items`, so a story that shows up on Reddit, Twitter, and in the news becomes *one* cluster with evidence from all three.
4. **Every analysis output is a typed row tied to a run.** A run records the pipeline, prompt versions, model, time window, and cost.
5. **Each layer keeps its language.** Collectors stay in Go or TS. New analysis and report code is TypeScript.

## Store

**One typed table per source.** Each source has its own volume and shape. Reddit comments run to millions of rows; news to a few thousand a day. So each table gets its own indexes, its own HNSW index on `embedding`, and, when needed, its own partitioning.

Every source table has these core columns, with the same names and types:

| column | notes |
|---|---|
| `id` | |
| `external_id` | Unique within the table. Used for dedup and idempotent upserts |
| `url`, `author`, `body` | |
| `published_at`, `collected_at` | `timestamptz`, UTC |
| `embedding` | pgvector. Written by `analyze/` |

Each table adds its own typed columns on top:

| table | extra columns (examples) |
|---|---|
| `reddit_posts` | subreddit, title, score, num_comments, permalink |
| `reddit_comments` | post_id (FK), parent_id, score, depth |
| `tweets` | username, list, engagement |
| `news_articles` | origin (`gdelt`, `galerts`, `hn`, `rss:<feed>`, …), title, lang |

**Reading across sources:** `analyzable_items` is a view that combines the core columns of every source table with `UNION ALL` and adds a `source` column. It stores nothing extra, and each source table keeps its own indexes.

**Analysis outputs** are shared tables, so analysis is never split by source:

| table | contents |
|---|---|
| `runs` | pipeline, prompt versions, model, window, status, cost |
| `item_labels` | run, relevant, score, categories, reasoning |
| `clusters` | run, title, summary, importance |
| `cluster_items` | which items belong to which cluster |
| `digests` | date, run, content validated against a schema |

`item_labels` and `cluster_items` point at items through an **exclusive arc**. Each has one nullable foreign key per source table (`reddit_post_id`, `reddit_comment_id`, `tweet_id`, `news_article_id`) and a `CHECK` constraint that exactly one of them is set. That keeps real foreign keys and integrity without a generic table.

**Adding a source:**
1. Create its table with the core columns.
2. Add a branch to `analyzable_items`.
3. Add one FK column to `item_labels` and `cluster_items`.
4. Widen the `CHECK`.

**Types:** the SQL migrations in `store/migrations/` are the source of truth. TypeScript types and zod schemas in `store/types/` mirror them.

## Repo layout (planned)

```
collect/
  reddit/            # Go: collection parts of ../reddit (clients, collectors, discovery)
  twitter/           # Go: worker from twitter-tools-public
  traditional-news/  # TS (Bun): usul fetchers, plus CNN and xAI from eye-of-sauron
  sync/              # TS: temporary jobs that copy existing tool tables into the source tables
  4chan/             # later (dredge4us)
store/
  migrations/        # source tables, analyzable_items view, analysis tables
  types/             # TS types and zod schemas that mirror the migrations
analyze/
  lib/               # LLM client and stages (filter, embed, cluster, summarize)
  prompts/           # versioned prompt files
  pipelines/         # cross-source digest, country, AI, …
  legacy/reddit/     # Go two-stage analyzer and report daemons, until they are ported
api/                 # reading API (Express): reports and story pages as JSON
frontend/            # Next.js reading pages (own package in the pnpm workspace)
infra/               # docker compose, DigitalOcean deploy, env templates
docs/                # source map, ADRs, runbook
```

## Where the code comes from

| Repo | What moves in | Goes to |
|---|---|---|
| `usul` | `fetch/` news collectors; `filter/lib` as the starting point for pipeline stages; `psql/` as reference | `collect/traditional-news`, `analyze/lib` |
| `reddit` | Collection packages and daemons; analyzer, pipeline, and report daemons | `collect/reddit`, `analyze/legacy/reddit` |
| `twitter-tools-public` | The worker | `collect/twitter` |
| `eye-of-sauron` | CNN and xAI collectors (ported to TS); importance prompts; analyst review TUI (if still used) | `collect/traditional-news`, `analyze/prompts`, `frontend/` or `tools/` |
| `dredge4us` (4chan) | Later, after the migration | `collect/4chan` |

Old repos are frozen (read-only) once their code has moved. Each moved folder gets an `ORIGIN.md` that records the source repo and commit.

## First 5 days

Goal: **a live digest on real data, led by clusters that span sources.**

Build order: source map → store schema and types → sync jobs → analysis pipeline → digest app. Moving code into `collect/` happens alongside this, since it doesn't touch the new tables.

**Out of scope for the first 5 days:**
- Porting reddit's Go analysis
- Shutting down eye-of-sauron's collectors
- 4chan
- CLIs
- Consolidating databases

## Open questions

- What the DB layout is today: which clusters, databases, and real columns each tool has. To be answered by the day-1 source map.
- Whether reddit's existing `post_snapshots` / `comment_snapshots` tables can serve as `reddit_posts` / `reddit_comments`.
- Where the digest is hosted, and how analysts sign in.
- Which topics the first digest covers: everything, or a first focus area such as AI or one country.
- Git history: keep it, or start from a fresh copy? Reddit's history contains a committed credential and binaries.
- Whether forecasters still use eye-of-sauron's review TUI every week for the Global Risks Weekly Roundup.
