-- How does the database run the meaning search of search_items (byMeaning in analyze/lib/find-items.ts)? Run it BEFORE and AFTER an index change
-- and compare the plans and times. Read only: EXPLAIN ANALYZE runs the SELECT, which writes nothing. Do not run it during a busy hour: it reads a lot.
--
--   psql "$DATABASE_URL" -f analyze/experiments/research/explain-search.sql
--
-- (Plain psql does not read .env: pass the URL yourself.) Run it twice and read the second run: the first one warms the cache.
-- What to look at in each plan:
--   * "Seq Scan on item_embeddings"  = it reads every row of every pool (kept, unwatched, chan) and throws most away: an index on
--     (model, published_at) WHERE pool = 'kept' would help. "Index Scan ... item_embeddings_kept_idx" or "Bitmap" = it already narrows by date.
--   * "Rows Removed by Filter" and "Buffers: shared read" (disk) against "hit" (memory): where the time goes.
--   * Execution Time, for 7, 30 and 90 days (the window of a run is 7 by default, hand searches go to 90).
-- The query vector is the vector of the newest kept item: a real 512-number vector of the same shape a search embeds. The model is the one the
-- app uses (NOVELTY.model); change it here if MODEL_EMBED is set differently.

\echo '== rows by pool (how much of the table the search can skip)'
SELECT pool, count(*) AS rows, min(published_at)::date AS oldest, max(published_at)::date AS newest
FROM item_embeddings WHERE model = 'openai/text-embedding-3-small' GROUP BY pool ORDER BY pool;

\echo '== indexes on item_embeddings'
SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'item_embeddings' ORDER BY indexname;

SELECT embedding::text AS qv FROM item_embeddings
WHERE pool = 'kept' AND model = 'openai/text-embedding-3-small' ORDER BY published_at DESC LIMIT 1 \gset

\echo '== 7 days'
EXPLAIN (ANALYZE, BUFFERS)
SELECT e.item_id::int AS id, (1 - (e.embedding <=> :'qv'::vector))::float8 AS similarity
FROM item_embeddings e
WHERE e.pool = 'kept' AND e.model = 'openai/text-embedding-3-small' AND e.published_at >= now() - make_interval(days => 7)
ORDER BY e.embedding <=> :'qv'::vector
LIMIT 60;

\echo '== 30 days'
EXPLAIN (ANALYZE, BUFFERS)
SELECT e.item_id::int AS id, (1 - (e.embedding <=> :'qv'::vector))::float8 AS similarity
FROM item_embeddings e
WHERE e.pool = 'kept' AND e.model = 'openai/text-embedding-3-small' AND e.published_at >= now() - make_interval(days => 30)
ORDER BY e.embedding <=> :'qv'::vector
LIMIT 60;

\echo '== 90 days'
EXPLAIN (ANALYZE, BUFFERS)
SELECT e.item_id::int AS id, (1 - (e.embedding <=> :'qv'::vector))::float8 AS similarity
FROM item_embeddings e
WHERE e.pool = 'kept' AND e.model = 'openai/text-embedding-3-small' AND e.published_at >= now() - make_interval(days => 90)
ORDER BY e.embedding <=> :'qv'::vector
LIMIT 60;
