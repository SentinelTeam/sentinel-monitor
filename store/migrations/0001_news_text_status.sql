ALTER TABLE "news_articles" ADD COLUMN "text_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "news_articles" ADD COLUMN "text_ready_at" timestamp with time zone;--> statement-breakpoint
-- Rows collected before the text service existed are not fetched afterwards.
UPDATE "news_articles" SET "text_status" = 'kept', "text_ready_at" = "collected_at";--> statement-breakpoint
CREATE INDEX "news_articles_text_pending_idx" ON "news_articles" USING btree ("collected_at") WHERE text_status = 'pending';