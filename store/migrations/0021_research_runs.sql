CREATE TABLE "research_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "research_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"question" text NOT NULL,
	"days" smallint NOT NULL,
	"cap_usd" numeric(6, 2) NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"partial" boolean DEFAULT false NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"report" jsonb,
	"error" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "research_runs_state" CHECK ("research_runs"."status" IN ('queued','working','done','failed','cancelled'))
);
--> statement-breakpoint
CREATE INDEX "research_runs_status_idx" ON "research_runs" USING btree ("status","id");--> statement-breakpoint
CREATE INDEX "research_runs_created_idx" ON "research_runs" USING btree ("created_at");