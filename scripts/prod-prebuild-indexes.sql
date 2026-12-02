-- For a big install (analyzable_items in the millions), BEFORE upgrading to the version with migration 0034_seq_scans (issue #20).
-- It does what that migration does, without blocking writes: the same two columns, embedded_at filled in batches, and the same five
-- indexes by the same names, built with CREATE INDEX CONCURRENTLY. The migration then finds everything there and does nothing.
-- A small install does not need this file: `pnpm db:migrate` is enough.
--
-- Run it as a file, not pasted, and not in a transaction (no -1 / --single-transaction): CONCURRENTLY refuses to run in one.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/prod-prebuild-indexes.sql
-- Connect to the database itself, not through a pooler in transaction mode. It can be run again: every step skips what is already done.
-- The index on analyzable_items (state, kind, id) is the long one (it reads the whole table) and needs free disk for its size.

\set ON_ERROR_STOP on

-- 1. The columns: nullable, no default, so only the catalog changes.
ALTER TABLE reddit_subreddits ADD COLUMN IF NOT EXISTS newest_comment_at timestamptz;
ALTER TABLE analyzable_items ADD COLUMN IF NOT EXISTS embedded_at timestamptz;

-- 2. embedded_at of the items that already have a vector, 5,000 rows a transaction. Before the partial index, which holds the items without one.
DO $$
DECLARE n integer;
BEGIN
  LOOP
    UPDATE analyzable_items q SET embedded_at = e.created_at
    FROM (
      SELECT e.item_id, min(e.created_at) AS created_at
      FROM item_embeddings e JOIN analyzable_items a ON a.id = e.item_id
      WHERE a.embedded_at IS NULL
      GROUP BY e.item_id
      LIMIT 5000
    ) e
    WHERE q.id = e.item_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n = 0;
    RAISE NOTICE 'embedded_at: % rows', n;
    COMMIT;
  END LOOP;
END $$;

-- 3. The indexes. The names and definitions are those of store/migrations/0034_seq_scans.sql: keep them identical.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "news_articles_collected_at_idx" ON "news_articles" USING btree ("collected_at");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "reddit_subreddits_scopes_idx" ON "reddit_subreddits" USING gin ("scopes");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "tweets_original_idx" ON "tweets" USING btree ((coalesce("retweeted_external_id", "external_id")));
CREATE INDEX CONCURRENTLY IF NOT EXISTS "analyzable_items_embed_idx" ON "analyzable_items" USING btree ("id") WHERE state IN ('ready','reported') AND summary IS NOT NULL AND embedded_at IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "analyzable_items_state_kind_id_idx" ON "analyzable_items" USING btree ("state","kind","id");

-- 4. The planner knows nothing about an expression index until the table is analyzed.
ANALYZE tweets;
ANALYZE reddit_subreddits;

-- 5. A CONCURRENTLY build that was interrupted leaves an INVALID index behind, which IF NOT EXISTS then takes for done. This must list nothing;
--    if it lists one, DROP INDEX CONCURRENTLY it and run this file again.
SELECT c.relname AS invalid_index FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE NOT i.indisvalid;
