-- Hand-edited (drizzle-kit generated the same statements; added: this header).
-- Three new, empty tables and nothing on analyzable_items, the hot table of the analysis: no column is added and no index is built on it.
-- The foreign keys point at analyzable_items from the new tables, so they read nothing; each takes a lock on analyzable_items for an instant.
-- Needs the pgvector extension (created in 0000; version 0.8.6 on the cluster on 2026-10-23).
CREATE TABLE "item_embeddings" (
	"item_id" bigint NOT NULL,
	"model" text NOT NULL,
	"embedding" vector(512) NOT NULL,
	"english" boolean NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_embeddings_item_id_model_pk" PRIMARY KEY("item_id","model")
);
--> statement-breakpoint
CREATE TABLE "item_novelty" (
	"item_id" bigint PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"nearest_item_id" bigint,
	"similarity" real,
	"scored_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_novelty_similarity_range" CHECK ("item_novelty"."similarity" BETWEEN -1 AND 1)
);
--> statement-breakpoint
CREATE TABLE "item_novelty_feedback" (
	"item_id" bigint NOT NULL,
	"user_id" text NOT NULL,
	"useful" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_embeddings" ADD CONSTRAINT "item_embeddings_item_id_analyzable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."analyzable_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_novelty" ADD CONSTRAINT "item_novelty_item_id_analyzable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."analyzable_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_novelty" ADD CONSTRAINT "item_novelty_nearest_item_id_analyzable_items_id_fk" FOREIGN KEY ("nearest_item_id") REFERENCES "public"."analyzable_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_novelty_feedback" ADD CONSTRAINT "item_novelty_feedback_item_id_analyzable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."analyzable_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_novelty_feedback" ADD CONSTRAINT "item_novelty_feedback_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_embeddings_search_idx" ON "item_embeddings" USING btree ("model","published_at") WHERE english;--> statement-breakpoint
CREATE INDEX "item_novelty_similarity_idx" ON "item_novelty" USING btree ("similarity");--> statement-breakpoint
CREATE UNIQUE INDEX "item_novelty_feedback_key" ON "item_novelty_feedback" USING btree ("item_id","user_id");