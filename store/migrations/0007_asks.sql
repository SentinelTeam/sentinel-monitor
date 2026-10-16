CREATE TABLE "ask_items" (
	"ask_id" bigint NOT NULL,
	"tweet_id" bigint NOT NULL,
	"pass" boolean,
	"reason" text,
	CONSTRAINT "ask_items_ask_id_tweet_id_pk" PRIMARY KEY("ask_id","tweet_id")
);
--> statement-breakpoint
CREATE TABLE "ask_jobs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ask_jobs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"filter_question" text NOT NULL,
	"summary_question" text NOT NULL,
	"list" text,
	"usernames" text[] DEFAULT '{}' NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"passed" integer DEFAULT 0 NOT NULL,
	"estimate_usd" numeric(8, 4) DEFAULT '0' NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"result" jsonb,
	"error" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "ask_jobs_state" CHECK ("ask_jobs"."status" IN ('queued','filtering','summarizing','done','failed','cancelled')),
	CONSTRAINT "ask_jobs_scope" CHECK (("ask_jobs"."list" IS NOT NULL) <> (cardinality("ask_jobs"."usernames") > 0))
);
--> statement-breakpoint
ALTER TABLE "ask_items" ADD CONSTRAINT "ask_items_ask_id_ask_jobs_id_fk" FOREIGN KEY ("ask_id") REFERENCES "public"."ask_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ask_items" ADD CONSTRAINT "ask_items_tweet_id_tweets_id_fk" FOREIGN KEY ("tweet_id") REFERENCES "public"."tweets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ask_items_unjudged_idx" ON "ask_items" USING btree ("ask_id","tweet_id") WHERE pass IS NULL;--> statement-breakpoint
CREATE INDEX "ask_jobs_status_idx" ON "ask_jobs" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "ask_jobs_created_idx" ON "ask_jobs" USING btree ("created_at");