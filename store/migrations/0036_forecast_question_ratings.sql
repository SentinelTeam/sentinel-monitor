CREATE TABLE "forecast_question_ratings" (
	"question_id" bigint NOT NULL,
	"rater" text NOT NULL,
	"interesting" smallint,
	"original" smallint,
	"verifiable" smallint,
	"clear" smallint,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forecast_question_ratings_marks" CHECK ("forecast_question_ratings"."interesting" BETWEEN 1 AND 5 AND "forecast_question_ratings"."original" BETWEEN 1 AND 5 AND "forecast_question_ratings"."verifiable" BETWEEN 1 AND 5 AND "forecast_question_ratings"."clear" BETWEEN 1 AND 5)
);
--> statement-breakpoint
ALTER TABLE "forecast_question_ratings" ADD CONSTRAINT "forecast_question_ratings_question_id_forecast_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."forecast_questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "forecast_question_ratings_key" ON "forecast_question_ratings" USING btree ("question_id","rater");