CREATE TABLE "reader_actions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reader_actions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"person" text NOT NULL,
	"action" text NOT NULL,
	"client" text NOT NULL,
	"target" text NOT NULL,
	"headline" text NOT NULL,
	"desk" text DEFAULT '' NOT NULL,
	"item_ids" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reader_actions_action" CHECK ("reader_actions"."action" IN ('mark', 'unmark', 'copy', 'download', 'card', 'minutes', 'read', 'unread', 'filter', 'open', 'view', 'expand')),
	CONSTRAINT "reader_actions_client" CHECK ("reader_actions"."client" IN ('web', 'tui'))
);
--> statement-breakpoint
CREATE INDEX "reader_actions_target_idx" ON "reader_actions" USING btree ("target");