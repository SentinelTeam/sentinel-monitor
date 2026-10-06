-- Added by hand: drizzle-kit doesn't generate extensions, and the vector columns below need this one.
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('running', 'done', 'failed');--> statement-breakpoint
CREATE TYPE "public"."reddit_subreddit_status" AS ENUM('candidate', 'active', 'paused', 'private', 'banned');--> statement-breakpoint
CREATE TYPE "public"."twitter_account_status" AS ENUM('active', 'paused', 'not_found');--> statement-breakpoint
CREATE TYPE "public"."item_kind" AS ENUM('evidence', 'restatement');--> statement-breakpoint
CREATE TYPE "public"."story_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TYPE "public"."entity_kind" AS ENUM('person', 'org', 'place', 'other');--> statement-breakpoint
CREATE TYPE "public"."date_precision" AS ENUM('hour', 'day', 'month', 'approx');--> statement-breakpoint
CREATE TYPE "public"."event_role" AS ENUM('actor', 'target', 'place', 'other');--> statement-breakpoint
CREATE TYPE "public"."claim_role" AS ENUM('subject', 'object');--> statement-breakpoint
CREATE TYPE "public"."claim_type" AS ENUM('factual', 'numeric', 'attribution', 'intent', 'forecast');--> statement-breakpoint
CREATE TYPE "public"."stance" AS ENUM('supports', 'refutes', 'restates');--> statement-breakpoint
CREATE TABLE "runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"pipeline" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"models" text[] DEFAULT '{}' NOT NULL,
	"prompt_versions" text[] DEFAULT '{}' NOT NULL,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "chan_posts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "chan_posts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"external_id" text NOT NULL,
	"url" text,
	"author" text,
	"body" text,
	"published_at" timestamp with time zone NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedding" vector(1536),
	"board" text NOT NULL,
	"thread_no" bigint NOT NULL,
	"is_op" boolean NOT NULL,
	"thread_subject" text
);
--> statement-breakpoint
CREATE TABLE "news_articles" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "news_articles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"external_id" text NOT NULL,
	"url" text,
	"author" text,
	"body" text,
	"published_at" timestamp with time zone NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedding" vector(1536),
	"origin" text NOT NULL,
	"title" text NOT NULL,
	"lang" text,
	"feed_tags" text[] DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reddit_comment_snapshots" (
	"comment_id" bigint NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"score" integer,
	"content_hash" text NOT NULL,
	CONSTRAINT "reddit_comment_snapshots_comment_id_observed_at_pk" PRIMARY KEY("comment_id","observed_at")
);
--> statement-breakpoint
CREATE TABLE "reddit_comments" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reddit_comments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"external_id" text NOT NULL,
	"url" text,
	"author" text,
	"body" text,
	"published_at" timestamp with time zone NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedding" vector(1536),
	"post_id" bigint NOT NULL,
	"parent_external_id" text NOT NULL,
	"content_hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reddit_post_snapshots" (
	"post_id" bigint NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"score" integer,
	"num_comments" integer,
	"upvote_ratio" real,
	"content_hash" text NOT NULL,
	CONSTRAINT "reddit_post_snapshots_post_id_observed_at_pk" PRIMARY KEY("post_id","observed_at")
);
--> statement-breakpoint
CREATE TABLE "reddit_posts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reddit_posts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"external_id" text NOT NULL,
	"url" text,
	"author" text,
	"body" text,
	"published_at" timestamp with time zone NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedding" vector(1536),
	"subreddit_id" bigint NOT NULL,
	"title" text NOT NULL,
	"permalink" text NOT NULL,
	"content_hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reddit_subreddits" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reddit_subreddits_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"tier" smallint DEFAULT 3 NOT NULL,
	"scopes" text[] DEFAULT '{}' NOT NULL,
	"status" "reddit_subreddit_status" DEFAULT 'candidate' NOT NULL,
	"subscribers" integer,
	"over18" boolean,
	"lang" text,
	"discovered_via" text NOT NULL,
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posts_interval_seconds" integer,
	"next_posts_at" timestamp with time zone,
	"posts_claimed_until" timestamp with time zone,
	"comments_interval_seconds" integer,
	"next_comments_at" timestamp with time zone,
	"comments_claimed_until" timestamp with time zone,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	CONSTRAINT "reddit_subreddits_tier_range" CHECK ("reddit_subreddits"."tier" BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE TABLE "tweets" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tweets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"external_id" text NOT NULL,
	"url" text,
	"author" text,
	"body" text,
	"published_at" timestamp with time zone NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedding" vector(1536),
	"account_id" bigint NOT NULL,
	"timeline_username" text NOT NULL,
	"is_retweet" boolean NOT NULL,
	"retweeted_external_id" text,
	"in_reply_to_external_id" text,
	"lang" text
);
--> statement-breakpoint
CREATE TABLE "twitter_accounts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "twitter_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"username" text NOT NULL,
	"user_id" text,
	"lists" text[] DEFAULT '{}' NOT NULL,
	"tier" smallint DEFAULT 2 NOT NULL,
	"status" "twitter_account_status" DEFAULT 'active' NOT NULL,
	"added_via" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"interval_seconds" integer NOT NULL,
	"next_poll_at" timestamp with time zone NOT NULL,
	"claimed_until" timestamp with time zone,
	"newest_tweet_id" text,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	CONSTRAINT "twitter_accounts_tier_range" CHECK ("twitter_accounts"."tier" BETWEEN 0 AND 2)
);
--> statement-breakpoint
CREATE TABLE "stories" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"summary" text,
	"relevant" boolean,
	"status" "story_status" DEFAULT 'open' NOT NULL,
	"is_baseline" boolean DEFAULT false NOT NULL,
	"first_seen" timestamp with time zone NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	"centroid" vector(1536),
	"created_run_id" bigint NOT NULL,
	"merged_into" bigint
);
--> statement-breakpoint
CREATE TABLE "story_items" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "story_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"story_id" bigint NOT NULL,
	"run_id" bigint NOT NULL,
	"reddit_post_id" bigint,
	"reddit_comment_id" bigint,
	"tweet_id" bigint,
	"news_article_id" bigint,
	"chan_post_id" bigint,
	"kind" "item_kind" NOT NULL,
	"note" text,
	"similarity" real,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_items_exactly_one_item" CHECK (num_nonnulls("story_items"."reddit_post_id", "story_items"."reddit_comment_id", "story_items"."tweet_id", "story_items"."news_article_id", "story_items"."chan_post_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "story_scopes" (
	"story_id" bigint NOT NULL,
	"scope" text NOT NULL,
	"dossier" text,
	"ref" text,
	"relevance" smallint NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" bigint NOT NULL,
	CONSTRAINT "story_scopes_story_id_scope_pk" PRIMARY KEY("story_id","scope"),
	CONSTRAINT "story_scopes_relevance_range" CHECK ("story_scopes"."relevance" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "entities" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "entities_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" "entity_kind" NOT NULL,
	"canonical_name" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"wikidata_id" text,
	"merged_into" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entity_mentions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "entity_mentions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"story_item_id" bigint NOT NULL,
	"surface" text NOT NULL,
	"kind" "entity_kind" NOT NULL,
	"entity_id" bigint,
	"run_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_entities" (
	"event_id" bigint NOT NULL,
	"entity_id" bigint NOT NULL,
	"role" "event_role" NOT NULL,
	CONSTRAINT "event_entities_event_id_entity_id_role_pk" PRIMARY KEY("event_id","entity_id","role")
);
--> statement-breakpoint
CREATE TABLE "event_evidence" (
	"event_id" bigint NOT NULL,
	"story_item_id" bigint NOT NULL,
	"quote" text NOT NULL,
	"run_id" bigint NOT NULL,
	CONSTRAINT "event_evidence_event_id_story_item_id_pk" PRIMARY KEY("event_id","story_item_id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"story_id" bigint NOT NULL,
	"occurred_at" timestamp with time zone,
	"date_precision" date_precision NOT NULL,
	"action" text NOT NULL,
	"description" text,
	"place_entity_id" bigint,
	"created_run_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claim_entities" (
	"claim_id" bigint NOT NULL,
	"entity_id" bigint NOT NULL,
	"role" "claim_role" NOT NULL,
	CONSTRAINT "claim_entities_claim_id_entity_id_role_pk" PRIMARY KEY("claim_id","entity_id","role")
);
--> statement-breakpoint
CREATE TABLE "claim_evidence" (
	"claim_id" bigint NOT NULL,
	"story_item_id" bigint NOT NULL,
	"stance" "stance" NOT NULL,
	"quote" text NOT NULL,
	"asserted_by_entity_id" bigint,
	"run_id" bigint NOT NULL,
	CONSTRAINT "claim_evidence_claim_id_story_item_id_pk" PRIMARY KEY("claim_id","story_item_id")
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "claims_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"story_id" bigint NOT NULL,
	"event_id" bigint,
	"text" text NOT NULL,
	"type" "claim_type" NOT NULL,
	"created_run_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_labels" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "item_labels_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" bigint NOT NULL,
	"reddit_post_id" bigint,
	"reddit_comment_id" bigint,
	"tweet_id" bigint,
	"news_article_id" bigint,
	"chan_post_id" bigint,
	"relevant" boolean NOT NULL,
	"score" smallint NOT NULL,
	"scopes" text[] DEFAULT '{}' NOT NULL,
	"reason" text NOT NULL,
	"model" text NOT NULL,
	"labeled_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_labels_exactly_one_item" CHECK (num_nonnulls("item_labels"."reddit_post_id", "item_labels"."reddit_comment_id", "item_labels"."tweet_id", "item_labels"."news_article_id", "item_labels"."chan_post_id") = 1),
	CONSTRAINT "item_labels_score_range" CHECK ("item_labels"."score" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "digests" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "digests_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"date" date NOT NULL,
	"run_id" bigint NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reddit_comment_snapshots" ADD CONSTRAINT "reddit_comment_snapshots_comment_id_reddit_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."reddit_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reddit_comments" ADD CONSTRAINT "reddit_comments_post_id_reddit_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."reddit_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reddit_post_snapshots" ADD CONSTRAINT "reddit_post_snapshots_post_id_reddit_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."reddit_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reddit_posts" ADD CONSTRAINT "reddit_posts_subreddit_id_reddit_subreddits_id_fk" FOREIGN KEY ("subreddit_id") REFERENCES "public"."reddit_subreddits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tweets" ADD CONSTRAINT "tweets_account_id_twitter_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."twitter_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stories" ADD CONSTRAINT "stories_created_run_id_runs_id_fk" FOREIGN KEY ("created_run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stories" ADD CONSTRAINT "stories_merged_into_stories_id_fk" FOREIGN KEY ("merged_into") REFERENCES "public"."stories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_items" ADD CONSTRAINT "story_items_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_items" ADD CONSTRAINT "story_items_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_items" ADD CONSTRAINT "story_items_reddit_post_id_reddit_posts_id_fk" FOREIGN KEY ("reddit_post_id") REFERENCES "public"."reddit_posts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_items" ADD CONSTRAINT "story_items_reddit_comment_id_reddit_comments_id_fk" FOREIGN KEY ("reddit_comment_id") REFERENCES "public"."reddit_comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_items" ADD CONSTRAINT "story_items_tweet_id_tweets_id_fk" FOREIGN KEY ("tweet_id") REFERENCES "public"."tweets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_items" ADD CONSTRAINT "story_items_news_article_id_news_articles_id_fk" FOREIGN KEY ("news_article_id") REFERENCES "public"."news_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_items" ADD CONSTRAINT "story_items_chan_post_id_chan_posts_id_fk" FOREIGN KEY ("chan_post_id") REFERENCES "public"."chan_posts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_scopes" ADD CONSTRAINT "story_scopes_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_scopes" ADD CONSTRAINT "story_scopes_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_merged_into_entities_id_fk" FOREIGN KEY ("merged_into") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_mentions" ADD CONSTRAINT "entity_mentions_story_item_id_story_items_id_fk" FOREIGN KEY ("story_item_id") REFERENCES "public"."story_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_mentions" ADD CONSTRAINT "entity_mentions_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_mentions" ADD CONSTRAINT "entity_mentions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_entities" ADD CONSTRAINT "event_entities_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_entities" ADD CONSTRAINT "event_entities_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_evidence" ADD CONSTRAINT "event_evidence_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_evidence" ADD CONSTRAINT "event_evidence_story_item_id_story_items_id_fk" FOREIGN KEY ("story_item_id") REFERENCES "public"."story_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_evidence" ADD CONSTRAINT "event_evidence_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_place_entity_id_entities_id_fk" FOREIGN KEY ("place_entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_created_run_id_runs_id_fk" FOREIGN KEY ("created_run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_entities" ADD CONSTRAINT "claim_entities_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_entities" ADD CONSTRAINT "claim_entities_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "claim_evidence_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "claim_evidence_story_item_id_story_items_id_fk" FOREIGN KEY ("story_item_id") REFERENCES "public"."story_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "claim_evidence_asserted_by_entity_id_entities_id_fk" FOREIGN KEY ("asserted_by_entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "claim_evidence_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_created_run_id_runs_id_fk" FOREIGN KEY ("created_run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_reddit_post_id_reddit_posts_id_fk" FOREIGN KEY ("reddit_post_id") REFERENCES "public"."reddit_posts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_reddit_comment_id_reddit_comments_id_fk" FOREIGN KEY ("reddit_comment_id") REFERENCES "public"."reddit_comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_tweet_id_tweets_id_fk" FOREIGN KEY ("tweet_id") REFERENCES "public"."tweets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_news_article_id_news_articles_id_fk" FOREIGN KEY ("news_article_id") REFERENCES "public"."news_articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_labels" ADD CONSTRAINT "item_labels_chan_post_id_chan_posts_id_fk" FOREIGN KEY ("chan_post_id") REFERENCES "public"."chan_posts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "digests" ADD CONSTRAINT "digests_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chan_posts_external_id_key" ON "chan_posts" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "chan_posts_published_at_idx" ON "chan_posts" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "chan_posts_embedding_idx" ON "chan_posts" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "news_articles_origin_external_id_key" ON "news_articles" USING btree ("origin","external_id");--> statement-breakpoint
CREATE INDEX "news_articles_url_idx" ON "news_articles" USING btree ("url");--> statement-breakpoint
CREATE INDEX "news_articles_published_at_idx" ON "news_articles" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "news_articles_embedding_idx" ON "news_articles" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "reddit_comments_external_id_key" ON "reddit_comments" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "reddit_comments_post_id_idx" ON "reddit_comments" USING btree ("post_id");--> statement-breakpoint
CREATE INDEX "reddit_comments_parent_idx" ON "reddit_comments" USING btree ("parent_external_id");--> statement-breakpoint
CREATE INDEX "reddit_comments_published_at_idx" ON "reddit_comments" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "reddit_comments_embedding_idx" ON "reddit_comments" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "reddit_posts_external_id_key" ON "reddit_posts" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "reddit_posts_subreddit_published_idx" ON "reddit_posts" USING btree ("subreddit_id","published_at");--> statement-breakpoint
CREATE INDEX "reddit_posts_published_at_idx" ON "reddit_posts" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "reddit_posts_embedding_idx" ON "reddit_posts" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "reddit_subreddits_name_key" ON "reddit_subreddits" USING btree ("name");--> statement-breakpoint
CREATE INDEX "reddit_subreddits_next_posts_idx" ON "reddit_subreddits" USING btree ("status","next_posts_at");--> statement-breakpoint
CREATE INDEX "reddit_subreddits_next_comments_idx" ON "reddit_subreddits" USING btree ("status","next_comments_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tweets_external_id_key" ON "tweets" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "tweets_account_published_idx" ON "tweets" USING btree ("account_id","published_at");--> statement-breakpoint
CREATE INDEX "tweets_published_at_idx" ON "tweets" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "tweets_embedding_idx" ON "tweets" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "twitter_accounts_username_key" ON "twitter_accounts" USING btree (lower("username"));--> statement-breakpoint
CREATE INDEX "twitter_accounts_next_poll_idx" ON "twitter_accounts" USING btree ("status","next_poll_at");--> statement-breakpoint
CREATE INDEX "stories_status_last_seen_idx" ON "stories" USING btree ("status","last_seen");--> statement-breakpoint
CREATE INDEX "stories_centroid_idx" ON "stories" USING hnsw ("centroid" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "story_items_reddit_post_story_key" ON "story_items" USING btree ("reddit_post_id","story_id");--> statement-breakpoint
CREATE UNIQUE INDEX "story_items_reddit_comment_story_key" ON "story_items" USING btree ("reddit_comment_id","story_id");--> statement-breakpoint
CREATE UNIQUE INDEX "story_items_tweet_story_key" ON "story_items" USING btree ("tweet_id","story_id");--> statement-breakpoint
CREATE UNIQUE INDEX "story_items_news_article_story_key" ON "story_items" USING btree ("news_article_id","story_id");--> statement-breakpoint
CREATE UNIQUE INDEX "story_items_chan_post_story_key" ON "story_items" USING btree ("chan_post_id","story_id");--> statement-breakpoint
CREATE INDEX "story_items_story_added_at_idx" ON "story_items" USING btree ("story_id","added_at");--> statement-breakpoint
CREATE UNIQUE INDEX "story_scopes_ref_key" ON "story_scopes" USING btree ("ref");--> statement-breakpoint
CREATE INDEX "story_scopes_scope_added_at_idx" ON "story_scopes" USING btree ("scope","added_at");--> statement-breakpoint
CREATE UNIQUE INDEX "entities_wikidata_id_key" ON "entities" USING btree ("wikidata_id");--> statement-breakpoint
CREATE INDEX "entities_aliases_idx" ON "entities" USING gin ("aliases");--> statement-breakpoint
CREATE INDEX "entity_mentions_story_item_idx" ON "entity_mentions" USING btree ("story_item_id");--> statement-breakpoint
CREATE INDEX "entity_mentions_entity_idx" ON "entity_mentions" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "event_entities_entity_idx" ON "event_entities" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "events_story_idx" ON "events" USING btree ("story_id");--> statement-breakpoint
CREATE INDEX "claim_entities_entity_idx" ON "claim_entities" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "claim_evidence_asserted_by_idx" ON "claim_evidence" USING btree ("asserted_by_entity_id");--> statement-breakpoint
CREATE INDEX "claims_story_idx" ON "claims" USING btree ("story_id");--> statement-breakpoint
CREATE INDEX "claims_event_idx" ON "claims" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_labels_reddit_post_run_key" ON "item_labels" USING btree ("reddit_post_id","run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_labels_reddit_comment_run_key" ON "item_labels" USING btree ("reddit_comment_id","run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_labels_tweet_run_key" ON "item_labels" USING btree ("tweet_id","run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_labels_news_article_run_key" ON "item_labels" USING btree ("news_article_id","run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_labels_chan_post_run_key" ON "item_labels" USING btree ("chan_post_id","run_id");--> statement-breakpoint
CREATE INDEX "item_labels_run_relevant_idx" ON "item_labels" USING btree ("run_id","relevant");--> statement-breakpoint
CREATE UNIQUE INDEX "digests_run_key" ON "digests" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "digests_date_idx" ON "digests" USING btree ("date");--> statement-breakpoint
CREATE VIEW "public"."analyzable_items" AS (
  SELECT 'reddit_post' AS kind, id, url, author,
         title || coalesce(E'

' || body, '') AS text, published_at, collected_at
    FROM reddit_posts
  UNION ALL
  SELECT 'reddit_comment', id, url, author, body, published_at, collected_at
    FROM reddit_comments
  UNION ALL
  SELECT 'tweet', id, url, author, body, published_at, collected_at
    FROM tweets
  UNION ALL
  SELECT 'news_article', id, url, author,
         title || coalesce(E'

' || body, ''), published_at, collected_at
    FROM news_articles
  UNION ALL
  SELECT 'chan_post', id, url, author, body, published_at, collected_at
    FROM chan_posts
);--> statement-breakpoint
CREATE VIEW "public"."desk_stories" AS (
  WITH sourced AS (
    SELECT si.story_id, si.kind, si.added_at,
           COALESCE('news:' || n.origin, 'reddit:' || sp.name, 'reddit:' || sc.name,
                    'twitter:' || t.author, '4chan:' || ch.board) AS source
    FROM story_items si
    LEFT JOIN news_articles n ON n.id = si.news_article_id
    LEFT JOIN reddit_posts p ON p.id = si.reddit_post_id
    LEFT JOIN reddit_subreddits sp ON sp.id = p.subreddit_id
    LEFT JOIN reddit_comments c ON c.id = si.reddit_comment_id
    LEFT JOIN reddit_posts pc ON pc.id = c.post_id
    LEFT JOIN reddit_subreddits sc ON sc.id = pc.subreddit_id
    LEFT JOIN tweets t ON t.id = si.tweet_id
    LEFT JOIN chan_posts ch ON ch.id = si.chan_post_id
  ),
  per_story AS (
    SELECT story_id,
           count(*) FILTER (WHERE kind = 'evidence')::int AS evidence_items,
           count(*) FILTER (WHERE kind = 'evidence' AND added_at > now() - interval '24 hours')::int AS evidence_24h,
           count(DISTINCT source) FILTER (WHERE kind = 'evidence')::int AS independent_sources
    FROM sourced GROUP BY story_id
  )
  SELECT ss.scope, s.id AS story_id, s.title, s.summary, ss.relevance, ss.ref, ss.added_at,
         s.first_seen, s.last_seen, ps.evidence_items, ps.evidence_24h, ps.independent_sources,
         CASE
           WHEN ss.added_at <= now() - interval '24 hours' AND ps.evidence_24h = 0 THEN 'quiet'
           WHEN ps.independent_sources < 2 THEN 'weak'
           WHEN ss.added_at > now() - interval '24 hours' AND NOT s.is_baseline THEN 'new'
           ELSE 'moved'
         END AS bucket
  FROM story_scopes ss
  JOIN stories s ON s.id = ss.story_id
  JOIN per_story ps ON ps.story_id = s.id
  WHERE s.status = 'open' AND s.merged_into IS NULL
);