# store

**Database**: Postgres with the pgvector extension.

## Design

![The source tables point at analyzable_items, which holds the state of every item; the tables the pipeline adds, the reports, the asks and research, the bookkeeping and the login sit around it](../docs/img/store.png)

Each source has its own typed table, so each is indexed for its own shape and volume. `analyzable_items` has one row per item and points at exactly one of them, so every stage finds its work in one table. What the pipeline learns about an item (its places, its original source, its embedding) is a table of its own that points back at `analyzable_items`. How the stages use it: [analysis-pipeline.md](../docs/designs/analysis-pipeline.md).

## Content

```
store/
  README.md            this file
  db.ts                database client
  migrate.ts           applies the migrations (pnpm db:migrate is migrate-cli.ts)
  schema/              the tables and views as TypeScript
  migrations/          the history: one numbered SQL file per schema change, generated from schema/
  schema.int.test.ts   tests of the database rules. Uses a throwaway Postgres
```

`schema/` is the definition of what the database looks like **now**.

`migrations/` is the history of how the database got that shape. You never write it by hand: `pnpm db:generate` compares `schema/` with the last snapshot kept in `migrations/meta/` and writes the next numbered SQL file. `pnpm db:migrate` (`migrate.ts`) lists the files a database has not seen yet, asks, applies them and records each in `drizzle.__drizzle_migrations`; if one fails it says why and applies none of them. `--yes` skips the question; `--check` only lists. So `schema/` says what the database is, and `migrations/` says how to get there from any earlier state.

## What's in the database

The list is by area. The definitions are in `schema/`; the count of tables on a fresh database is the query at the end of this file.

| Area | Tables |
|---|---|
| Sources (one typed table each, same core columns) | `reddit_posts`, `reddit_comments`, `reddit_post_snapshots`, `reddit_comment_snapshots`, `reddit_subreddits` (the poll queue), `tweets`, `twitter_accounts` (the poll queue), `news_articles`, `chan_posts` (with `post_no`, the post's number on its board, and an index on `(board, thread_no, post_no)`), `chan_threads` (a ledger of the 4chan threads the collector has handled: `fetched`, `gone` or `baseline`; see `collect/chan`) |
| The pipeline's state | `analyzable_items` (one row per item: its state, the output of each stage, the lease of the worker holding it; a table, not a view), `analysis_leases` (named locks for the single-instance jobs), `llm_spend` (one row per LLM call, the source of the daily cap), `analysis_settings`, `filter_scores` |
| What the pipeline adds to an item | `item_places`, `item_originals` and `resolved_links` (the original source of an item), `item_embeddings`, `item_novelty` and `item_novelty_feedback` (possibly new) |
| Reports | `digests` (daily), `weekly_digests`, `country_lead_runs` and `country_leads` (the Countries page), `forecast_runs`, `forecast_questions` and `forecast_question_ratings` (the forecasting questions of a weekly), `question_forecasts` (the forecasts of those questions, one per version), `question_resolutions` (how each question turned out after its deadline; experimental) |
| What readers do | `reader_actions` (one row for each thing a signed-in person does with what they read, on the site or in the terminal reader: marking, copying, downloading and so on, listed in `schema/reader-actions.ts`; only the action, not what it means; only added to, and nothing reads it yet) |
| Asks | `ask_jobs`, `ask_items`, `lookups` (event lookups), `research_runs` (deep research) |
| Login | `auth_user`, `auth_session`, `auth_account`, `auth_verification` (Better Auth) |
| Stories layer (no code reads or writes these tables, except `runs`, which the reports use) | `runs`, `item_labels`, `stories`, `story_items`, `story_scopes`, `entities`, `entity_mentions`, `events`, `event_entities`, `event_evidence`, `claims`, `claim_entities`, `claim_evidence`, and the view `desk_stories` |

Every source table has the same core columns (`id`, `external_id`, `url`, `author`, `body`, `published_at`, `collected_at`, `embedding`), defined once in `schema/_shared.ts`. `analyzable_items` reads exactly those, so every collector must fill them ([collector guide](../collect/README.md#adding-a-collector)).

`schema/index.ts` lists the files in dependency order: a file only imports from the ones above it.

## Changing the schema

1. Edit the files in `schema/`.
2. `pnpm db:generate`: writes the next numbered SQL file into `migrations/`.
3. **Read the generated SQL.** Check that it does what you meant, above all that it doesn't drop or rewrite a table that holds data.
4. Commit the schema change and the migration together.
5. `pnpm db:migrate`: applies the migrations that haven't been applied to the database in `DATABASE_URL`.

Rules:

- **Never edit a migration after it has been applied anywhere.** Fix it with a new one.
- **A migration only adds.** A new table or column, never a removal or a rename of something the running code uses: going back to an earlier version of the code must still work on the newer database. To remove or rename, add the new thing in one version and take the old one away in a later version, when no deployed code reads it.
- **A schema change always goes through a migration.** `drizzle-kit push` (which changes a database straight from `schema/`, with no migration file, and can offer to drop tables) has no `pnpm` script on purpose.
- **Hand-edit generated SQL only for what Drizzle can't express** (today: `CREATE EXTENSION IF NOT EXISTS vector`), and say so in a comment in the file.
- Adding a source touches: its table with the core columns in `schema/sources.ts`; in `schema/analysis.ts`, a nullable foreign key column on `analyzable_items`, a unique index on it, and the `exactly_one_item` CHECK widened to count it (each row points at exactly one item); the same arc in `item_labels` and `story_items` if the old stories layer should know it (4chan was added there too); and the code that handles each kind of item (no list is kept: `grep -rl chan_post analyze api frontend` finds the places the last source added, about twenty files, in the queue, the stages, the reports and the API). `analyzable_items` is the hot table, with millions of rows and workers writing to it every few seconds, so hand-edit the generated SQL to add the foreign key and the CHECK as `NOT VALID`; migration `0008_analysis_chan_posts.sql` explains how and why.
- Run migrations against the cluster's **direct** connection string, not the connection pool. (Recommended practice for schema changes)

## Setting up a new database

1. Create the database, on a Postgres that offers the extensions `vector` (pgvector) and `unaccent`.
2. `DATABASE_URL=<direct connection string> pnpm db:migrate`. The migrations create the two extensions, the tables, the indexes and the views. Creating `vector` takes a superuser: with another role, have an administrator run `CREATE EXTENSION vector;` in the database first.
3. Fill the poll queues: `pnpm collect:reddit:seed` and `pnpm collect:twitter:seed`.

The server side of this (the lines of `.env`, the Postgres that comes with compose, a connection pool) is in [deploy/README.md](../deploy/README.md#database).

To check that it worked:

```sql
SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';  -- the tables of schema/ (51 after migration 0033)
SELECT extversion FROM pg_extension WHERE extname = 'vector';                                               -- a version
SELECT * FROM drizzle.__drizzle_migrations;                                                                  -- one row per applied migration
```

## Tests

`pnpm test:db` starts a throwaway Postgres on this machine (`deploy/test-db.yml`), and `pnpm test:integration` runs the `*.int.test.ts` files against it. The test setup refuses to connect to any database that isn't on this machine. It builds the test database from `migrations/`, so the tests run the same SQL as a real database.

## Connections

`db.ts` opens a pool of at most `DB_POOL_MAX` connections per process (default 5). Behind DigitalOcean's connection pooler (transaction mode) set `DB_POOLER=true`, because prepared statements don't work there. Running `db:migrate` through the pool was not tried, which is why the rule above says to use the direct connection.
