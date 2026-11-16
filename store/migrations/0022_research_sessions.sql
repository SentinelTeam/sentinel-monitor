CREATE TABLE "research_commands" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "research_commands_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"args" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "research_runs" DROP CONSTRAINT "research_runs_state";--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "mode" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "round" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "state" jsonb;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "waiting_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "research_runs" ADD COLUMN "created_by_name" text;--> statement-breakpoint
ALTER TABLE "research_commands" ADD CONSTRAINT "research_commands_run_id_research_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."research_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_commands_run_idx" ON "research_commands" USING btree ("run_id","id");--> statement-breakpoint
ALTER TABLE "research_runs" ADD CONSTRAINT "research_runs_mode" CHECK ("research_runs"."mode" IN ('auto','supervised'));--> statement-breakpoint
ALTER TABLE "research_runs" ADD CONSTRAINT "research_runs_state" CHECK ("research_runs"."status" IN ('queued','working','waiting','done','failed','cancelled'));