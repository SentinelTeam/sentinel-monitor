DROP INDEX "weekly_digests_week_end_idx";--> statement-breakpoint
ALTER TABLE "weekly_digests" ADD COLUMN "topic" text;--> statement-breakpoint
CREATE INDEX "weekly_digests_week_end_idx" ON "weekly_digests" USING btree ("topic","week_end");