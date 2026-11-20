-- Where did a fact get lost? For one research run and one term, shows whether the term is in
--   1. the evidence (the items the searchers retrieved: title or summary),
--   2. the findings the searchers wrote (the steps of kind 'findings'),
--   3. the report the main model wrote.
-- Read it top to bottom: a term that is in 1 but not in 2 was lost by the searcher; in 2 but not in 3, by the writer; not in 1, never retrieved.
--
-- Read only. Run it against the database you want to look at:
--   psql "$DATABASE_URL" -v run=123 -v term="'%seiz%'" -f analyze/experiments/research/omission-check.sql
-- `run` is the research_runs id; `term` is a SQL ILIKE pattern, quoted (the % are part of it). Plain psql cannot read .env: pass the URL yourself.
-- The evidence is in `state`, which a run has only after its first round; for a run without one, part 1 is empty and part 3 still works.

\echo '== 1. evidence: items whose title or summary has the term'
SELECT i->>'key' AS key, i->>'source' AS source, left(i->>'publishedAt', 10) AS day, left(coalesce(i->>'title', i->>'summary'), 90) AS title
FROM research_runs r, jsonb_array_elements(coalesce(r.state->'evidence'->'items', '[]'::jsonb)) AS i
WHERE r.id = :run AND (i->>'title' ILIKE :term OR i->>'summary' ILIKE :term)
ORDER BY i->>'publishedAt' DESC;

\echo '== 2. searcher findings that have the term (one row per search)'
SELECT s->>'delegate' AS search, left(regexp_replace(s->>'text', '\s+', ' ', 'g'), 200) AS findings_start,
       (SELECT count(*) FROM regexp_matches(s->>'text', replace(replace(:term, '%', ''), '_', ''), 'gi')) AS times
FROM research_runs r, jsonb_array_elements(r.steps) AS s
WHERE r.id = :run AND s->>'kind' = 'findings' AND s->>'text' ILIKE :term
ORDER BY (s->>'delegate')::int;

\echo '== 3. the report: does it have the term?'
SELECT r.id, (r.report->>'text' ILIKE :term) AS in_report, r.status
FROM research_runs r
WHERE r.id = :run;
