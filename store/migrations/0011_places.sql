-- Hand-edited (drizzle-kit generated the same statements; added: this header, IF NOT EXISTS on the three columns and on the last index).
-- analyzable_items is the hot table of the analysis, with millions of rows, and the workers write to it every few seconds:
--   * the three new columns are cheap: a nullable column, and a NOT NULL with a constant default, are changed in the catalog only
--     (no row is rewritten, Postgres 11 and later);
--   * the foreign key is on the NEW, empty item_places, so it reads nothing (it takes a lock on analyzable_items for an instant);
--   * the partial index at the end reads the whole of analyzable_items once and blocks writes to it meanwhile (seconds, like the
--     unique index of 0008). Just run the migration: that is fine. To avoid even that, do these two steps by hand BEFORE `db:migrate`
--     (the index needs the columns, so they come first; the migration then skips both, because of IF NOT EXISTS):
--       ALTER TABLE analyzable_items ADD COLUMN IF NOT EXISTS places_at timestamptz,
--         ADD COLUMN IF NOT EXISTS places_prompt text, ADD COLUMN IF NOT EXISTS places_attempts smallint NOT NULL DEFAULT 0;
--       CREATE INDEX CONCURRENTLY IF NOT EXISTS analyzable_items_places_idx ON analyzable_items (id)
--         WHERE state IN ('ready','reported') AND places_at IS NULL AND places_attempts < 3;
CREATE TABLE "item_places" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "item_places_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"item_id" bigint NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"kind" text NOT NULL,
	"country" text DEFAULT '' NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_places_kind" CHECK ("item_places"."kind" IN ('city','region','water','facility','other')),
	CONSTRAINT "item_places_role" CHECK ("item_places"."role" IN ('event','mention'))
);
--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD COLUMN IF NOT EXISTS "places_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD COLUMN IF NOT EXISTS "places_prompt" text;--> statement-breakpoint
ALTER TABLE "analyzable_items" ADD COLUMN IF NOT EXISTS "places_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "item_places" ADD CONSTRAINT "item_places_item_id_analyzable_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."analyzable_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "item_places_item_key" ON "item_places" USING btree ("item_id","name_key","kind");--> statement-breakpoint
CREATE INDEX "item_places_key_idx" ON "item_places" USING btree ("name_key","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analyzable_items_places_idx" ON "analyzable_items" USING btree ("id") WHERE state IN ('ready','reported') AND places_at IS NULL AND places_attempts < 3;