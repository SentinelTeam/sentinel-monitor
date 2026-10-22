-- Hand-edited (drizzle-kit generated the same statements; added: this header, IF NOT EXISTS on the table).
-- A new, empty table. Its foreign key points at analyzable_items, the hot table: adding it takes a lock on that table for an instant
-- and reads nothing (the new table is empty), as in 0011. Nothing reads or writes item_originals until a report runs with BRAVE_KEY set.
CREATE TABLE IF NOT EXISTS "item_originals" (
	"item_id" bigint PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"url" text,
	"title" text,
	"query" text NOT NULL,
	"model" text NOT NULL,
	"searched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_originals" ADD CONSTRAINT "item_originals_item_id_analyzable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."analyzable_items"("id") ON DELETE cascade ON UPDATE no action;