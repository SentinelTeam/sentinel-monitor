CREATE TABLE "forecast_questions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "forecast_questions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" bigint NOT NULL,
	"storyline_id" text NOT NULL,
	"storyline_headline" text NOT NULL,
	"origin" text NOT NULL,
	"draft" text,
	"title" text NOT NULL,
	"background" text NOT NULL,
	"window_start" date NOT NULL,
	"deadline" date NOT NULL,
	"resolution" text NOT NULL,
	"sources" jsonb NOT NULL,
	"used" jsonb NOT NULL,
	"problems" jsonb NOT NULL,
	"verdict" jsonb,
	"kept" boolean NOT NULL,
	"duplicate_of" bigint,
	"text_hash" text NOT NULL,
	"embedding" vector(512),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forecast_questions_window" CHECK ("forecast_questions"."deadline" > "forecast_questions"."window_start")
);
--> statement-breakpoint
CREATE TABLE "forecast_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "forecast_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"weekly_digest_id" bigint NOT NULL,
	"status" text DEFAULT 'working' NOT NULL,
	"backfilled" boolean DEFAULT false NOT NULL,
	"model" text NOT NULL,
	"storylines" integer DEFAULT 0 NOT NULL,
	"questions" integer DEFAULT 0 NOT NULL,
	"kept" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "forecast_questions" ADD CONSTRAINT "forecast_questions_run_id_forecast_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."forecast_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_questions" ADD CONSTRAINT "forecast_questions_duplicate_of_forecast_questions_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."forecast_questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_weekly_digest_id_weekly_digests_id_fk" FOREIGN KEY ("weekly_digest_id") REFERENCES "public"."weekly_digests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "forecast_questions_hash_key" ON "forecast_questions" USING btree ("text_hash");--> statement-breakpoint
CREATE INDEX "forecast_questions_run_idx" ON "forecast_questions" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "forecast_questions_deadline_idx" ON "forecast_questions" USING btree ("deadline") WHERE "forecast_questions"."kept";--> statement-breakpoint
CREATE INDEX "forecast_runs_weekly_idx" ON "forecast_runs" USING btree ("weekly_digest_id");