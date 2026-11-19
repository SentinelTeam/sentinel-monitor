-- Custom (Drizzle cannot express any of it). The words stored for the search by words (migration 0026) now lose their accents, so that a search
-- for "pena" finds "Peña" and one for "asuncion" finds "Asunción": `unaccent` on the text here, and on the query in analyze/lib/find-items.ts.
-- The index is dropped while the rows are rewritten and built once after, as in 0026.
CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
DROP INDEX "item_embeddings_words_idx";--> statement-breakpoint
CREATE OR REPLACE FUNCTION item_embeddings_set_search() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pool = 'kept' THEN
    SELECT to_tsvector('simple', unaccent(coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary)) INTO NEW.search
    FROM analyzable_items a
    LEFT JOIN news_articles n ON n.id = a.news_article_id
    LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
    LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id
    WHERE a.id = NEW.item_id AND a.summary IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
UPDATE "item_embeddings" e
SET search = to_tsvector('simple', unaccent(coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary))
FROM analyzable_items a
LEFT JOIN news_articles n ON n.id = a.news_article_id
LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id
WHERE a.id = e.item_id AND e.pool = 'kept' AND a.summary IS NOT NULL;--> statement-breakpoint
CREATE INDEX "item_embeddings_words_idx" ON "item_embeddings" USING gin ("search");
