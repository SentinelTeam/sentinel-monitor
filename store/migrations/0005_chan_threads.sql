CREATE TABLE "chan_threads" (
	"board" text NOT NULL,
	"thread_no" bigint NOT NULL,
	"status" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chan_threads_board_thread_no_pk" PRIMARY KEY("board","thread_no"),
	CONSTRAINT "chan_threads_status" CHECK ("chan_threads"."status" IN ('fetched', 'gone', 'baseline'))
);
--> statement-breakpoint
CREATE INDEX "chan_threads_seen_at_idx" ON "chan_threads" USING btree ("seen_at");