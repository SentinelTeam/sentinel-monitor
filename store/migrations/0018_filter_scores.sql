CREATE TABLE "filter_scores" (
	"item_id" bigint NOT NULL,
	"model" text NOT NULL,
	"score" double precision NOT NULL,
	"scored_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "filter_scores_item_id_model_pk" PRIMARY KEY("item_id","model")
);
--> statement-breakpoint
ALTER TABLE "filter_scores" ADD CONSTRAINT "filter_scores_item_id_analyzable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."analyzable_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "filter_scores_model_scored_at_idx" ON "filter_scores" USING btree ("model","scored_at");