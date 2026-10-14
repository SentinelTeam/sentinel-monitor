# store

**Database**: Postgres with the pgvector extension.

## Design

- [Store sketch](../docs/img/store-sketch.png): 
    - One typed table per source.
    - Cross-source view.
    - Story layer 
- [Store example](../docs/img/store-example.png): two stories followed through every table

## Content

```
store/
  README.md            -
  db.ts                database client
  schema/              the tables and views as TypeScript
  migrations/          the history of ...
  schema.int.test.ts   tests of the database rules. Uses a throwaway Postgres
```

`schema/` is the definition of what the database looks like **now**.

`migrations/` is generated from ... better explanation here please

## What's in the database

28 tables on a fresh database after migration `0005` (counted with the query at the end of this file). The list below is older than that: it misses the tables the analysis and the digests added in migrations `0002`–`0004` (`analysis_leases`, `llm_spend`, `weekly_digests`, and `analyzable_items`, which is a table now).

| Area | Tables |
|---|---|
| Sources (one typed table each, same core columns) | `reddit_posts`, `reddit_comments`, `reddit_post_snapshots`, `reddit_comment_snapshots`, `reddit_subreddits` (the poll queue), `tweets`, `twitter_accounts` (the poll queue), `news_articles`, `chan_posts` (with `post_no`, the post's number on its board, and an index on `(board, thread_no, post_no)`), `chan_threads` (a ledger of the 4chan threads the collector has handled: `fetched`, `gone` or `baseline`; see `collect/chan`) |
| Analysis runs and labels | `runs`, `item_labels` |
| Stories | `stories`, `story_items`, `story_scopes` |
| Entities, events, claims | `entities`, `entity_mentions`, `events`, `event_entities`, `event_evidence`, `claims`, `claim_entities`, `claim_evidence` |
| Output | `digests` |
| Views  | `analyzable_items` (every source in one shape), `desk_stories` (what each desk sees now) |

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
- **Never run `pnpm db:push` on a database that holds data.** It compares and rewrites, and can offer to drop tables. It's for a throwaway local database only.
- **Hand-edit generated SQL only for what Drizzle can't express** (today: `CREATE EXTENSION IF NOT EXISTS vector`), and say so in a comment in the file.
- Adding a source touches four things: its table with the core columns, a branch in the `analyzable_items` view, one foreign key in `item_labels` and in `story_items`, and the `CHECK` that says each row points at exactly one item.
- Run migrations against the cluster's **direct** connection string, not the connection pool. (Recommended practice for schema changes)

## Setting up a new database

1. Create the database, with the pgvector extension available on the cluster.
2. `DATABASE_URL=<direct connection string> pnpm db:migrate`. The first migration creates the extension, the tables, the indexes and the views.
3. Fill the poll queues: `pnpm collect:reddit:seed` and `pnpm collect:twitter:seed`.

The server side of this (cluster, pool, trusted sources, `.env`) is in [deploy/README.md](../deploy/README.md#database-first-time-only).

To check that it worked:

```sql
SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';  -- 28
SELECT extversion FROM pg_extension WHERE extname = 'vector';                                               -- a version
SELECT * FROM drizzle.__drizzle_migrations;                                                                  -- one row per applied migration
```

## Tests

`pnpm test:db` starts a throwaway Postgres on this machine (`deploy/test-db.yml`), and `pnpm test:integration` runs the `*.int.test.ts` files against it. The test setup refuses to connect to any database that isn't on this machine.

## Connections

`db.ts` opens a pool of at most `DB_POOL_MAX` connections per process (default 5). Behind DigitalOcean's connection pooler (transaction mode) set `DB_POOLER=true`, because prepared statements don't work there.

## Status

`migrations/` has the first migration, `0000_init.sql`, generated from `schema/` for the new production cluster, which starts empty. The older database was built with `db:push` and hand-picked SQL, so nothing records how it got its shape (see "Migration baseline" in [status.md](../docs/status.md)); the new one has a real history from the first day.

Done:
- `0000_init.sql` is generated, and `CREATE EXTENSION IF NOT EXISTS vector` is added at the top by hand.
- It was applied to a throwaway Postgres 18 and gives the same schema as `drizzle-kit export`.
- The integration tests build their database from `migrations/`, so tests run the same SQL as production.

Not done:
- Applying it to the new cluster. Can its admin user run `CREATE EXTENSION`?
- Running `db:migrate` through the connection pool. Nobody has tried it, which is why the rule above says to use the direct connection.
