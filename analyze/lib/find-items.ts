// Finding the kept items that are about something: by meaning (the stored vectors) and by words (names and places, which a vector can miss),
// merged. Used by the event lookup (analyze/steps/lookup.ts) and by deep research (analyze/research/tools.ts).
import { client as sql } from '../../store/db';
import { LOOKUP, NOVELTY } from '../config';
import { itemLinks } from '../steps/report';
import { embedTexts } from './embed';
import { type Found, type Hit, collapseCopies, mergeHits, searchTerms, similarityBar, termsIn } from './lookup';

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
  // `e.search` holds the words of the title and summary, made when the row was saved (migration 0026) and indexed: this used to build them
  // for every item of the last days on each call (7 to 60 seconds). The words are stored without accents (migration 0028) and the query loses its
  // own, so "pena" finds "Peña".
  const rows = await sql<{ id: number }[]>`
    WITH q AS (SELECT to_tsquery('simple', unaccent(${query})) AS q)
    SELECT e.item_id::int AS id
    FROM item_embeddings e, q
    WHERE e.pool = 'kept' AND e.model = ${NOVELTY.model} AND e.published_at >= now() - make_interval(days => ${days})
      AND e.search @@ q.q
    ORDER BY ts_rank(e.search, q.q) DESC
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
async function details(ids: number[], vector: number[] | null): Promise<Detail[]> {
  if (!ids.length) return [];
  return sql<Detail[]>`
    SELECT a.id::int AS id, a.kind, a.summary, (1 - (e.embedding <=> ${vector ? JSON.stringify(vector) : null}::vector))::float8 AS similarity,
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

// The text of one item (its key is n12, p3, c9, t5 or x7: the letter and the analyzable_items id), for a model that wants to read what the source says
// and not only the summary. For news the text is the page's, when the text service fetched it (news_articles.text_status says which it is).
// Null when the key names nothing (the row is gone).
export interface ItemText {
  body: string | null;
  textStatus: string | null; // news only: 'fetched', 'kept', 'failed' (or 'pending', which search never returns)
}
export async function readItemText(key: string): Promise<ItemText | null> {
  const id = /^[ncptx](\d+)$/.exec(key)?.[1];
  if (!id) return null;
  const rows = await sql<{ body: string | null; text_status: string | null }[]>`
    SELECT coalesce(n.body, p.body, c.body, t.body, ch.body) AS body, n.text_status
    FROM analyzable_items a
    LEFT JOIN news_articles n ON n.id = a.news_article_id
    LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
    LEFT JOIN reddit_comments c ON c.id = a.reddit_comment_id
    LEFT JOIN tweets t ON t.id = a.tweet_id
    LEFT JOIN chan_posts ch ON ch.id = a.chan_post_id
    WHERE a.id = ${id}::bigint`;
  return rows[0] ? { body: rows[0].body, textStatus: rows[0].text_status } : null;
}

const KEY: Record<string, string> = {
  news_article: 'n',
  reddit_post: 'p',
  reddit_comment: 'c',
  tweet: 't',
  chan_post: 'x',
};

// What happened inside one search, stage by stage, for whoever wants to show it (the research trace does). Times are in milliseconds.
export interface SearchDetail {
  terms: string[]; // the words the word search looked for
  embedMs: number; // turning the description into a vector
  vector: { ms: number; candidates: number; best: number | null; worst: number | null }; // the nearest by meaning, and how close they were
  words: { ms: number; candidates: number }; // the matches by words (0 candidates when the description had no usable word)
  merge: { bar: number; kept: number }; // the similarity bar used, and how many items passed it
  collapse: { before: number; after: number }; // copies of one headline merged into one
  returned: number;
  items: { key: string; similarity: number | null; via: 'meaning' | 'words' | 'both'; copies: number }[]; // what was returned, newest first
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const ms = (since: number) => Math.round(performance.now() - since);

// What a search uses: the vectors and the words together (the default), only the words, or only the vectors.
export type FindMode = 'both' | 'words' | 'meaning';

// The kept items of the last `days` days that are about `description`, best first (at most maxItems, newest first): the two searches below,
// merged, with copies of the same headline collapsed. `onDetail`, when given, is told what each stage did.
export async function findItems(
  description: string,
  days: number,
  maxItems: number,
  onUsage: (u: { costUsd: number; inputTokens: number; outputTokens: number }) => void | Promise<void>,
  onDetail?: (detail: SearchDetail) => void,
  mode: FindMode = 'both',
): Promise<Found[]> {
  const terms = searchTerms(description);
  const byVector = mode !== 'words';
  const byTerms = mode !== 'meaning';
  const t = performance.now();
  // 'words' needs no vector, so no embedding is paid for and no similarity is known (null).
  const vector = byVector
    ? (await embedTexts([description], { model: NOVELTY.model, dimensions: NOVELTY.dimensions, onUsage }))[0]!
    : null;
  const embedMs = byVector ? ms(t) : 0;
  // The two searches run at the same time; each is timed on its own.
  const timed = async <T>(search: () => Promise<T>) => {
    const start = performance.now();
    return { found: await search(), ms: ms(start) };
  };
  const [meaning, wordsFound] = await Promise.all([
    timed(() => (vector ? byMeaning(vector, days) : Promise.resolve([]))),
    timed(() => (byTerms ? byWords(terms, days) : Promise.resolve([]))),
  ]);
  const near = meaning.found;
  const worded = wordsFound.found;
  const rows = new Map(
    (await details([...new Set([...near.map((n) => n.id), ...worded])], vector)).map((r) => [r.id, r]),
  );
  const hit = (id: number): Hit | null => {
    const r = rows.get(id);
    return r ? { id, similarity: r.similarity, words: termsIn(terms, `${r.title ?? ''} ${r.summary}`) } : null;
  };
  const nearHits = near.map((n) => hit(n.id)).filter((h): h is Hit => !!h);
  const wordHits = worded.map(hit).filter((h): h is Hit => !!h);
  const merged = mergeHits(nearHits, wordHits, byTerms ? terms.length : 0, Infinity);
  const idOfKey = new Map<string, number>();
  const found = merged.map((h): Found => {
    const r = rows.get(h.id)!;
    const links = itemLinks(r.kind, r.kind === 'reddit_comment' ? (r.url ?? r.permalink) : r.url, r.permalink);
    const key = `${KEY[r.kind]}${r.id}`;
    idOfKey.set(key, h.id);
    return {
      key,
      kind: r.kind,
      source: r.source ?? '',
      title: r.title,
      summary: r.summary,
      url: links.url,
      discussionUrl: links.discussionUrl,
      publishedAt: new Date(r.published_at).toISOString(),
      lang: r.lang,
      similarity: h.similarity === null ? null : round3(h.similarity),
      copies: 1,
    };
  });
  const collapsed = collapseCopies(found);
  const result = collapsed
    .slice(0, maxItems)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.key.localeCompare(b.key));

  if (onDetail) {
    const nearIds = new Set(near.map((n) => n.id));
    const wordIds = new Set(worded);
    onDetail({
      terms,
      embedMs,
      vector: {
        ms: meaning.ms,
        candidates: near.length,
        best: near.length ? round3(near[0]!.similarity) : null,
        worst: near.length ? round3(near[near.length - 1]!.similarity) : null,
      },
      words: { ms: wordsFound.ms, candidates: worded.length },
      merge: { bar: round3(similarityBar([...nearHits, ...wordHits])), kept: merged.length },
      collapse: { before: found.length, after: collapsed.length },
      returned: result.length,
      items: result.map((i) => {
        const id = idOfKey.get(i.key)!;
        return {
          key: i.key,
          similarity: i.similarity,
          via: nearIds.has(id) ? (wordIds.has(id) ? 'both' : 'meaning') : 'words',
          copies: i.copies,
        };
      }),
    });
  }
  return result;
}
