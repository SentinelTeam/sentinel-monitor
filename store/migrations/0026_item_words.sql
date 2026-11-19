-- Hand-edited, for what Drizzle cannot express: the trigger and the backfill, and the order (fill the column first, index it after, so the
-- index is built once and not row by row). The words are those the search by words used to build on every call (analyze/lib/find-items.ts):
-- the title (a news article's, a post's, a 4chan thread's subject) and the summary, in the 'simple' configuration.
ALTER TABLE "item_embeddings" ADD COLUMN "search" "tsvector";--> statement-breakpoint
CREATE FUNCTION item_embeddings_set_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pool = 'kept' THEN
    SELECT to_tsvector('simple', coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary) INTO NEW.search
    FROM analyzable_items a
    LEFT JOIN news_articles n ON n.id = a.news_article_id
    LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
    LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id
    WHERE a.id = NEW.item_id AND a.summary IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER item_embeddings_search_trg BEFORE INSERT ON "item_embeddings" FOR EACH ROW EXECUTE FUNCTION item_embeddings_set_search();--> statement-breakpoint
UPDATE "item_embeddings" e
SET search = to_tsvector('simple', coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary)
FROM analyzable_items a
LEFT JOIN news_articles n ON n.id = a.news_article_id
LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id
WHERE a.id = e.item_id AND e.pool = 'kept' AND a.summary IS NOT NULL;--> statement-breakpoint
CREATE INDEX "item_embeddings_words_idx" ON "item_embeddings" USING gin ("search");
