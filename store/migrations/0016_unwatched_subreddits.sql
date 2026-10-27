-- Hand-edited (drizzle-kit generated the same statements; added: this header).
-- A new subreddit status ('sampled': posts only, about once a day) and one column on item_embeddings, a small table (about 30,000 rows) that nothing
-- but the novelty worker reads. ADD COLUMN with a constant default rewrites nothing. Not on analyzable_items, the hot table.
ALTER TYPE "public"."reddit_subreddit_status" ADD VALUE 'sampled' BEFORE 'paused';--> statement-breakpoint
ALTER TABLE "item_embeddings" ADD COLUMN "unwatched" boolean DEFAULT false NOT NULL;