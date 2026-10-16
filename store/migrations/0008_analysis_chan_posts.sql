-- Hand-edited (drizzle-kit generated the same statements, but with plain ADD CONSTRAINT): analyzable_items is the hot table of
-- the analysis, with millions of rows, and the workers write to it every few seconds. A plain foreign key and a plain CHECK each
-- read every existing row while they hold a lock that blocks the table, all inside this one transaction. As NOT VALID they take
-- the lock for an instant, read nothing, and are enforced for every row written from now on; the old rows (none of which has a
-- 4chan post, so all of them satisfy both) are simply not re-checked. The unique index is built normally (a few seconds of
-- blocked writes: CONCURRENTLY cannot run inside a migration).
-- Optionally, any time later and without blocking writes, mark them checked:
--   ALTER TABLE analyzable_items VALIDATE CONSTRAINT analyzable_items_chan_post_id_chan_posts_id_fk;
--   ALTER TABLE analyzable_items VALIDATE CONSTRAINT analyzable_items_exactly_one_item;
ALTER TABLE "analyzable_items" DROP CONSTRAINT "analyzable_items_exactly_one_item";--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD COLUMN "chan_post_id" bigint;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_chan_post_id_chan_posts_id_fk" FOREIGN KEY ("chan_post_id") REFERENCES "public"."chan_posts"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "analyzable_items_chan_post_key" ON "analyzable_items" USING btree ("chan_post_id");--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_exactly_one_item" CHECK (num_nonnulls("analyzable_items"."news_article_id", "analyzable_items"."reddit_post_id", "analyzable_items"."reddit_comment_id", "analyzable_items"."tweet_id", "analyzable_items"."chan_post_id") = 1) NOT VALID;
