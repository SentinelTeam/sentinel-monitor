CREATE TABLE "forum_comments" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "forum_comments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"external_id" text NOT NULL,
	"url" text,
	"author" text,
	"body" text,
	"published_at" timestamp with time zone NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedding" vector(1536),
	"post_id" bigint NOT NULL,
	"parent_external_id" text,
	"score" integer
);
--> statement-breakpoint
ALTER TABLE "forum_comments" ADD CONSTRAINT "forum_comments_post_id_news_articles_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."news_articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "forum_comments_external_id_key" ON "forum_comments" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "forum_comments_post_id_idx" ON "forum_comments" USING btree ("post_id");--> statement-breakpoint
CREATE INDEX "forum_comments_published_at_idx" ON "forum_comments" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "forum_comments_embedding_idx" ON "forum_comments" USING hnsw ("embedding" vector_cosine_ops);