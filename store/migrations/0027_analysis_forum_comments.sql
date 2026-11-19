-- Hand-edited, as 0008_analysis_chan_posts.sql was (read its header for the why): the two foreign keys and the two CHECKs are NOT VALID.
-- analyzable_items is the hot table of the analysis, with millions of rows and workers writing to it every few seconds; a plain foreign key
-- or CHECK reads every old row while it blocks the table. As NOT VALID they take the lock for an instant and are enforced for every row
-- written from now on; no old row has a forum comment, so none can break them. The unique indexes are built normally (the columns are empty).
-- Optionally, any time later and without blocking writes, mark them checked:
--   ALTER TABLE analyzable_items VALIDATE CONSTRAINT analyzable_items_forum_comment_id_forum_comments_id_fk;
--   ALTER TABLE analyzable_items VALIDATE CONSTRAINT analyzable_items_exactly_one_item;
--   ALTER TABLE item_labels VALIDATE CONSTRAINT item_labels_forum_comment_id_forum_comments_id_fk;
--   ALTER TABLE item_labels VALIDATE CONSTRAINT item_labels_exactly_one_item;
ALTER TABLE "item_labels" DROP CONSTRAINT "item_labels_exactly_one_item";--> statement-breakpoint
ALTER TABLE "analyzable_items" DROP CONSTRAINT "analyzable_items_exactly_one_item";--> statement-breakpoint
ALTER TABLE "item_labels" ADD COLUMN "forum_comment_id" bigint;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD COLUMN "forum_comment_id" bigint;--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_forum_comment_id_forum_comments_id_fk" FOREIGN KEY ("forum_comment_id") REFERENCES "public"."forum_comments"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_forum_comment_id_forum_comments_id_fk" FOREIGN KEY ("forum_comment_id") REFERENCES "public"."forum_comments"("id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "item_labels_forum_comment_run_key" ON "item_labels" USING btree ("forum_comment_id","run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "analyzable_items_forum_comment_key" ON "analyzable_items" USING btree ("forum_comment_id");--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_exactly_one_item" CHECK (num_nonnulls("item_labels"."reddit_post_id", "item_labels"."reddit_comment_id", "item_labels"."tweet_id", "item_labels"."news_article_id", "item_labels"."chan_post_id", "item_labels"."forum_comment_id") = 1) NOT VALID;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_exactly_one_item" CHECK (num_nonnulls("analyzable_items"."news_article_id", "analyzable_items"."reddit_post_id", "analyzable_items"."reddit_comment_id", "analyzable_items"."tweet_id", "analyzable_items"."chan_post_id", "analyzable_items"."forum_comment_id") = 1) NOT VALID;