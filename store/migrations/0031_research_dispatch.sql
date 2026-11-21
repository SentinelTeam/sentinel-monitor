-- An agent the person sends to find something out in their own words (a check with a question and no lead), and how a finished check was used.
-- Existing rows all have a lead, so the new constraints hold for them; nothing is rewritten.
ALTER TABLE "research_checks" ALTER COLUMN "lead_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "research_checks" ADD COLUMN "question" text;--> statement-breakpoint
ALTER TABLE "research_checks" ADD COLUMN "used_as" text;--> statement-breakpoint
ALTER TABLE "research_checks" ADD CONSTRAINT "research_checks_target" CHECK ("research_checks"."lead_id" IS NOT NULL OR "research_checks"."question" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "research_checks" ADD CONSTRAINT "research_checks_used_as" CHECK ("research_checks"."used_as" IS NULL OR "research_checks"."used_as" IN ('agent','leads','both'));