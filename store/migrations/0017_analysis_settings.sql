CREATE TABLE "analysis_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"hosts" text[],
	"changed_by" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
