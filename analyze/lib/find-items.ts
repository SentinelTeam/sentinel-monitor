// Finding the kept items that are about something: by meaning (the stored vectors) and by words (names and places, which a vector can miss),
// merged. Used by the event lookup (analyze/steps/lookup.ts) and by deep research (analyze/research/tools.ts).
import { client as sql } from '../../store/db';
import { LOOKUP, NOVELTY } from '../config';
import { itemLinks } from '../steps/report';
import { embedTexts } from './embed';
import { type Found, type Hit, collapseCopies, mergeHits, searchTerms, termsIn } from './lookup';

// The nearest kept items by meaning, closest first.
async function byMeaning(vector: number[], days: number): Promise<{ id: number; similarity: number }[]> {
  const v = JSON.stringify(vector);
  return sql<{ id: number; similarity: number }[]>`
    SELECT e.item_id::int AS id, (1 - (e.embedding <=> ${v}::vector))::float8 AS similarity
    FROM item_embeddings e
    WHERE e.pool = 'kept' AND e.model = ${NOVELTY.model} AND e.published_at >= now() - make_interval(days => ${days})
    ORDER BY e.embedding <=> ${v}::vector
    LIMIT ${LOOKUP.vectorTake}`;
}

// The kept items whose title or summary contain any of the terms, best matching first. The terms are letters and digits only (searchTerms),
// so joining them into a tsquery cannot make it say anything else.
async function byWords(terms: string[], days: number): Promise<number[]> {
  if (!terms.length) return [];
  const query = terms.join(' | ');
  const rows = await sql<{ id: number }[]>`
    WITH q AS (SELECT to_tsquery('simple', ${query}) AS q)
    SELECT a.id::int AS id
    FROM item_embeddings e
    JOIN analyzable_items a ON a.id = e.item_id
    LEFT JOIN news_articles n ON n.id = a.news_article_id
    LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
    LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id, q
    WHERE e.pool = 'kept' AND e.model = ${NOVELTY.model} AND e.published_at >= now() - make_interval(days => ${days})
      AND a.summary IS NOT NULL
      AND to_tsvector('simple', coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary) @@ q.q
    ORDER BY ts_rank(to_tsvector('simple', coalesce(n.title, p.title, ch.thread_subject, '') || ' ' || a.summary), q.q) DESC
    LIMIT ${LOOKUP.keywordTake}`;
  return rows.map((r) => r.id);
}

interface Detail {
  id: number;
  kind: string;
  summary: string;
  source: string;
  title: string | null;
  url: string | null;
  permalink: string | null;
  published_at: string;
  lang: string | null;
  similarity: number | null;
}

// What the model and the page need of each item: the source, the title, the summary and where to read it.
async function details(ids: number[], vector: number[]): Promise<Detail[]> {
  if (!ids.length) return [];
  return sql<Detail[]>`
    SELECT a.id::int AS id, a.kind, a.summary, (1 - (e.embedding <=> ${JSON.stringify(vector)}::vector))::float8 AS similarity,
      CASE a.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name WHEN 'reddit_comment' THEN 'r/' || cs.name
                  WHEN 'tweet' THEN '@' || coalesce(t.author, ta.username) WHEN 'chan_post' THEN '4chan/' || ch.board END AS source,
      CASE a.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN 'Comment on: ' || cp.title
                  WHEN 'chan_post' THEN CASE WHEN ch.is_op THEN ch.thread_subject ELSE 'Reply in: ' || ch.thread_subject END END AS title,
      CASE a.kind WHEN 'news_article' THEN n.url WHEN 'reddit_post' THEN p.url WHEN 'reddit_comment' THEN c.url
                  WHEN 'tweet' THEN t.url WHEN 'chan_post' THEN ch.url END AS url,
      CASE a.kind WHEN 'reddit_post' THEN p.permalink WHEN 'reddit_comment' THEN cp.permalink END AS permalink,
      coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at)::text AS published_at,
      CASE a.kind WHEN 'news_article' THEN n.lang WHEN 'reddit_post' THEN ps.lang WHEN 'reddit_comment' THEN cs.lang WHEN 'tweet' THEN t.lang END AS lang
    FROM analyzable_items a
    LEFT JOIN item_embeddings e ON e.item_id = a.id AND e.model = ${NOVELTY.model}
    LEFT JOIN news_articles n ON n.id = a.news_article_id
    LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id LEFT JOIN reddit_subreddits ps ON ps.id = p.subreddit_id
    LEFT JOIN reddit_comments c ON c.id = a.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
      LEFT JOIN reddit_subreddits cs ON cs.id = cp.subreddit_id
    LEFT JOIN tweets t ON t.id = a.tweet_id LEFT JOIN twitter_accounts ta ON ta.id = t.account_id
    LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id
    WHERE a.id = ANY(${ids}::bigint[]) AND a.summary IS NOT NULL`;
}

const KEY: Record<string, string> = {
  news_article: 'n',
  reddit_post: 'p',
  reddit_comment: 'c',
  tweet: 't',
  chan_post: 'x',
};

// The kept items of the last `days` days that are about `description`, best first (at most maxItems, newest first): the two searches below,
// merged, with copies of the same headline collapsed.
export async function findItems(
  description: string,
  days: number,
  maxItems: number,
  onUsage: (u: { costUsd: number; inputTokens: number; outputTokens: number }) => void | Promise<void>,
): Promise<Found[]> {
  const terms = searchTerms(description);
  const [vector] = await embedTexts([description], {
    model: NOVELTY.model,
    dimensions: NOVELTY.dimensions,
    onUsage,
  });
  const [near, worded] = await Promise.all([byMeaning(vector!, days), byWords(terms, days)]);
  const rows = new Map(
    (await details([...new Set([...near.map((n) => n.id), ...worded])], vector!)).map((r) => [r.id, r]),
  );
  const hit = (id: number): Hit | null => {
    const r = rows.get(id);
    return r ? { id, similarity: r.similarity, words: termsIn(terms, `${r.title ?? ''} ${r.summary}`) } : null;
  };
  const merged = mergeHits(
    near.map((n) => hit(n.id)).filter((h): h is Hit => !!h),
    worded.map(hit).filter((h): h is Hit => !!h),
    terms.length,
    Infinity,
  );
  const found = merged.map((h): Found => {
    const r = rows.get(h.id)!;
    const links = itemLinks(r.kind, r.kind === 'reddit_comment' ? (r.url ?? r.permalink) : r.url, r.permalink);
    return {
      key: `${KEY[r.kind]}${r.id}`,
      kind: r.kind,
      source: r.source ?? '',
      title: r.title,
      summary: r.summary,
      url: links.url,
      discussionUrl: links.discussionUrl,
      publishedAt: new Date(r.published_at).toISOString(),
      lang: r.lang,
      similarity: h.similarity === null ? null : Math.round(h.similarity * 1000) / 1000,
      copies: 1,
    };
  });
  return collapseCopies(found)
    .slice(0, maxItems)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.key.localeCompare(b.key));
}
