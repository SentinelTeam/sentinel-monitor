CREATE TABLE "question_resolutions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "question_resolutions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"question_id" bigint NOT NULL,
	"outcome" text NOT NULL,
	"agreed" boolean NOT NULL,
	"readings" jsonb NOT NULL,
	"decision" jsonb,
	"reader_model" text NOT NULL,
	"decider_model" text,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_resolutions_outcome" CHECK ("question_resolutions"."outcome" IN ('yes', 'no', 'cant_tell')),
	CONSTRAINT "question_resolutions_decision" CHECK ("question_resolutions"."agreed" = ("question_resolutions"."decision" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "question_resolutions" ADD CONSTRAINT "question_resolutions_question_id_forecast_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."forecast_questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "question_resolutions_question_key" ON "question_resolutions" USING btree ("question_id");