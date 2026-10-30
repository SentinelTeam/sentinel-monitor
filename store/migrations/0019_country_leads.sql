CREATE TABLE "country_lead_runs" (
	"country" text NOT NULL,
	"day" date NOT NULL,
	"prompt" text NOT NULL,
	"model" text NOT NULL,
	"comments" integer NOT NULL,
	"shown" integer NOT NULL,
	"leads" integer NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "country_lead_runs_country_day_prompt_pk" PRIMARY KEY("country","day","prompt")
);
--> statement-breakpoint
CREATE TABLE "country_leads" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "country_leads_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"country" text NOT NULL,
	"day" date NOT NULL,
	"prompt" text NOT NULL,
	"position" smallint NOT NULL,
	"headline" text NOT NULL,
	"summary" text NOT NULL,
	"why_it_matters" text NOT NULL,
	"importance" smallint NOT NULL,
	"confidence" text NOT NULL,
	"coverage" text NOT NULL,
	"related_item_ids" bigint[] DEFAULT '{}' NOT NULL,
	"comment_ids" bigint[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "country_leads_importance_range" CHECK ("country_leads"."importance" BETWEEN 1 AND 10),
	CONSTRAINT "country_leads_confidence" CHECK ("country_leads"."confidence" IN ('low','medium','high')),
	CONSTRAINT "country_leads_coverage" CHECK ("country_leads"."coverage" IN ('related','new'))
);
--> statement-breakpoint
CREATE INDEX "country_leads_day_idx" ON "country_leads" USING btree ("day","country");