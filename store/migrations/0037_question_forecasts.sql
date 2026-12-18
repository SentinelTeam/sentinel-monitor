CREATE TABLE "question_forecasts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "question_forecasts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"question_id" bigint NOT NULL,
	"version" smallint NOT NULL,
	"model" text NOT NULL,
	"forecaster" text NOT NULL,
	"probability" numeric(5, 2) NOT NULL,
	"low" numeric(5, 2) NOT NULL,
	"high" numeric(5, 2) NOT NULL,
	"runs" jsonb NOT NULL,
	"research" text NOT NULL,
	"sources" jsonb NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_forecasts_version" CHECK ("question_forecasts"."version" BETWEEN 1 AND 4),
	CONSTRAINT "question_forecasts_range" CHECK ("question_forecasts"."low" >= 0 AND "question_forecasts"."low" <= "question_forecasts"."probability" AND "question_forecasts"."probability" <= "question_forecasts"."high" AND "question_forecasts"."high" <= 100)
);
--> statement-breakpoint
ALTER TABLE "question_forecasts" ADD CONSTRAINT "question_forecasts_question_id_forecast_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."forecast_questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "question_forecasts_key" ON "question_forecasts" USING btree ("question_id","version","model");--> statement-breakpoint
CREATE UNIQUE INDEX "question_forecasts_hash_key" ON "question_forecasts" USING btree ("content_hash");