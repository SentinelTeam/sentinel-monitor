-- An index for the meaning search of research and the event lookup (byMeaning in analyze/lib/find-items.ts), which reads the kept rows of a model by date.
-- The only btree index on item_embeddings, item_embeddings_search_idx, covers just `WHERE english`, which that query does not ask for, so it could not use it.
-- A plain CREATE INDEX: it blocks writes to item_embeddings while it builds, so run the migration at a quiet hour. IF NOT EXISTS lets the same index be
-- built first by hand with CREATE INDEX CONCURRENTLY (no write block; it cannot run inside a migration) and this file then does nothing.
CREATE INDEX IF NOT EXISTS "item_embeddings_kept_idx" ON "item_embeddings" USING btree ("model","published_at") WHERE pool = 'kept';
