-- Hand-edited (drizzle-kit generated the same statement; added: this header, IF NOT EXISTS).
-- One nullable column on analyzable_items, the hot table with millions of rows. A nullable column with no default is a change in the
-- catalog only (no row is rewritten, no scan), so it takes its lock for an instant and the workers keep writing. Null means "the
-- stage 2 prompt did not ask" (every row from before review.v2); true or false is the model's answer.
ALTER TABLE "analyzable_items" ADD COLUMN IF NOT EXISTS "old_news" boolean;
