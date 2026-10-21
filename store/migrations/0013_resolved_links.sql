-- Hand-edited (drizzle-kit generated the same statement; added: this header, IF NOT EXISTS).
-- A new, empty table that nothing reads until the report that follows short links runs: it touches no existing table and takes no
-- lock on one, so it is safe to run while the workers are running.
CREATE TABLE IF NOT EXISTS "resolved_links" (
	"url" text PRIMARY KEY NOT NULL,
	"final_url" text,
	"resolved_at" timestamp with time zone DEFAULT now() NOT NULL
);
