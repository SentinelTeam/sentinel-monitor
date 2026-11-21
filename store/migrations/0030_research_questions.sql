CREATE TABLE "research_questions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "research_questions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" bigint NOT NULL,
	"question" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"answer" text,
	"removed" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(8, 6) DEFAULT '0' NOT NULL,
	"error" text,
	"created_by" text NOT NULL,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	CONSTRAINT "research_questions_state" CHECK ("research_questions"."status" IN ('queued','working','done','failed'))
);
--> statement-breakpoint
ALTER TABLE "research_questions" ADD CONSTRAINT "research_questions_run_id_research_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."research_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_questions_run_idx" ON "research_questions" USING btree ("run_id","id");