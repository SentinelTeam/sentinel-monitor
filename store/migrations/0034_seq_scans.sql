-- Hand-edited (drizzle-kit generated the same statements; added: this header, IF NOT EXISTS on the two columns and the five indexes, and the UPDATE that fills embedded_at).
-- Indexes and two columns for the queries that read whole tables on every call (issue #20).
--   * the two new columns are nullable with no default: changed in the catalog only, no row is rewritten;
--   * the UPDATE touches one analyzable_items row per item that has a vector in item_embeddings (the kept items: tens of thousands, not the
--     millions of the table). It has to come before the last index, which holds the items still without one;
--   * each CREATE INDEX reads its table once and blocks writes to it meanwhile. On a small install just run the migration. On a big one
--     (analyzable_items in the millions) run scripts/prod-prebuild-indexes.sql by hand BEFORE `db:migrate`: it adds the same columns, fills
--     embedded_at in batches and builds the same indexes, by the same names, with CREATE INDEX CONCURRENTLY, which does not block writes.
--     The migration then does nothing, because of IF NOT EXISTS. (A migration runs in a transaction, where CONCURRENTLY is not allowed.)
ALTER TABLE "reddit_subreddits" ADD COLUMN IF NOT EXISTS "newest_comment_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD COLUMN IF NOT EXISTS "embedded_at" timestamp with time zone;--> statement-breakpoint
UPDATE "analyzable_items" q SET "embedded_at" = e.created_at
FROM (SELECT item_id, min(created_at) AS created_at FROM "item_embeddings" GROUP BY item_id) e
WHERE q.id = e.item_id AND q.embedded_at IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "news_articles_collected_at_idx" ON "news_articles" USING btree ("collected_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reddit_subreddits_scopes_idx" ON "reddit_subreddits" USING gin ("scopes");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tweets_original_idx" ON "tweets" USING btree ((coalesce("retweeted_external_id", "external_id")));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analyzable_items_state_kind_id_idx" ON "analyzable_items" USING btree ("state","kind","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analyzable_items_embed_idx" ON "analyzable_items" USING btree ("id") WHERE state IN ('ready','reported') AND summary IS NOT NULL AND embedded_at IS NULL;
