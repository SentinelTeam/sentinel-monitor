CREATE TABLE "research_checks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "research_checks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" bigint NOT NULL,
	"lead_id" text NOT NULL,
	"base_round" integer NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"findings" text,
	"evidence" jsonb,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cost_usd" numeric(8, 6) DEFAULT '0' NOT NULL,
	"error" text,
	"decision" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "research_checks" ADD CONSTRAINT "research_checks_run_id_research_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."research_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_checks_run_idx" ON "research_checks" USING btree ("run_id","id");