-- Hand-edited (drizzle-kit generated a plain `ADD COLUMN "post_no" bigint NOT NULL`, which fails on a table that has rows): the column
-- is added empty, filled from external_id ('<board>/<post number>') and only then made NOT NULL. On a table with no rows, which is
-- what every database has when this is applied (the 4chan collector had not run yet), the UPDATE touches nothing.
ALTER TABLE "chan_posts" ADD COLUMN "post_no" bigint;--> statement-breakpoint
UPDATE "chan_posts" SET "post_no" = split_part("external_id", '/', 2)::bigint WHERE "post_no" IS NULL;--> statement-breakpoint
ALTER TABLE "chan_posts" ALTER COLUMN "post_no" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "chan_posts_thread_idx" ON "chan_posts" USING btree ("board","thread_no","post_no");
