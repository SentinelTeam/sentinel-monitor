-- analyzable_items was a view that nothing read; it becomes the table of items and their analysis state.
DROP VIEW "public"."analyzable_items";--> statement-breakpoint
CREATE TABLE "analysis_leases" (
	"name" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analyzable_items" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "analyzable_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"news_article_id" bigint,
	"reddit_post_id" bigint,
	"reddit_comment_id" bigint,
	"tweet_id" bigint,
	"state" text DEFAULT 'pending_1' NOT NULL,
	"skip_reason" text,
	"relevant" boolean,
	"score_1" smallint,
	"scopes" text[] DEFAULT '{}' NOT NULL,
	"reason_1" text,
	"model_1" text,
	"prompt_1" text,
	"summary" text,
	"importance" smallint,
	"reason_2" text,
	"model_2" text,
	"prompt_2" text,
	"text_chars" integer,
	"report_id" bigint,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analyzable_items_exactly_one_item" CHECK (num_nonnulls("analyzable_items"."news_article_id", "analyzable_items"."reddit_post_id", "analyzable_items"."reddit_comment_id", "analyzable_items"."tweet_id") = 1),
	CONSTRAINT "analyzable_items_state" CHECK ("analyzable_items"."state" IN ('skipped','pending_1','rejected_1','pending_2','rejected_2','ready','reported','failed')),
	CONSTRAINT "analyzable_items_score_1_range" CHECK ("analyzable_items"."score_1" BETWEEN 1 AND 10),
	CONSTRAINT "analyzable_items_importance_range" CHECK ("analyzable_items"."importance" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "llm_spend" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "llm_spend_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"stage" text NOT NULL,
	"model" text NOT NULL,
	"cost_usd" numeric(10, 6) NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_news_article_id_news_articles_id_fk" FOREIGN KEY ("news_article_id") REFERENCES "public"."news_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_reddit_post_id_reddit_posts_id_fk" FOREIGN KEY ("reddit_post_id") REFERENCES "public"."reddit_posts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_reddit_comment_id_reddit_comments_id_fk" FOREIGN KEY ("reddit_comment_id") REFERENCES "public"."reddit_comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_tweet_id_tweets_id_fk" FOREIGN KEY ("tweet_id") REFERENCES "public"."tweets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD CONSTRAINT "analyzable_items_report_id_digests_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."digests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "analyzable_items_news_article_key" ON "analyzable_items" USING btree ("news_article_id");--> statement-breakpoint
CREATE UNIQUE INDEX "analyzable_items_reddit_post_key" ON "analyzable_items" USING btree ("reddit_post_id");--> statement-breakpoint
CREATE UNIQUE INDEX "analyzable_items_reddit_comment_key" ON "analyzable_items" USING btree ("reddit_comment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "analyzable_items_tweet_key" ON "analyzable_items" USING btree ("tweet_id");--> statement-breakpoint
CREATE INDEX "analyzable_items_claim_idx" ON "analyzable_items" USING btree ("state","kind","enqueued_at");--> statement-breakpoint
CREATE INDEX "analyzable_items_report_idx" ON "analyzable_items" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "llm_spend_at_idx" ON "llm_spend" USING btree ("at");