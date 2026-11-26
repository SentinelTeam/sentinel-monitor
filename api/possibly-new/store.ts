// "Possibly new": the kept items that nothing earlier resembles (docs/designs/new-kind.md; GET /possibly-new in api/app.ts). The worker
// (analyze/steps/novelty.ts) stores for each English kept item its closest earlier kept item and the similarity to it; what is *flagged* is
// decided here, when it is read, so there is no threshold stored to go stale: the items rated MIN_IMPORTANCE or more, of the last
// BASELINE_DAYS days, are ranked by novelty (one minus the similarity) and the top SHARE of them is flagged. The baseline is fixed, so the same
// item is flagged or not whatever period the page asks for.
import { client as sql } from '../../store/db';
import { itemLinks } from '../../analyze/steps/report';
import type { ChanNewItem, PossiblyNewItem } from './schemas';
import type { MapCountryItem } from '../map/schemas';

export const POSSIBLY_NEW = { share: 0.03, minImportance: 7, baselineDays: 7 } as const;
// 4chan's thread openers are about 4,000 a day and nothing rates them, so the share is smaller: about 40 a day.
export const CHAN_NEW = { share: 0.01, baselineDays: 7 } as const;

export interface NoveltyQuery {
  days: number;
  kinds?: string[]; // missing: all
  source?: string; // part of the feed, subreddit, account or board
  limit: number;
}

export interface ChanNoveltyQuery {
  days: number;
  board?: string; // part of the board name: g, biz, int…
  limit: number;
}

export interface NoveltyStore {
  list(q: NoveltyQuery): Promise<PossiblyNewItem[]>;
  listChan(q: ChanNoveltyQuery): Promise<ChanNewItem[]>;
}

interface CardRow {
  id: number;
  kind: string;
  source: string;
  title: string | null;
  summary: string | null;
  importance: number;
  url: string | null;
  permalink: string | null;
  thread_url: string | null;
  published_at: string;
}

// The card of an item, as the map's panel shows it.
const cardColumns = sql`
  q.id::int AS id, q.kind, q.summary, q.importance::int AS importance,
  CASE q.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name
              WHEN 'reddit_comment' THEN 'r/' || cs.name WHEN 'chan_post' THEN '4chan/' || ch.board ELSE '@' || t.author END AS source,
  CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title
              WHEN 'chan_post' THEN ch.thread_subject END AS title,
  coalesce(n.url, p.url, c.url, t.url, ch.url) AS url, p.permalink, cp.url AS thread_url,
  coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at)::text AS published_at`;
const cardJoins = sql`
  LEFT JOIN news_articles n ON n.id = q.news_article_id
  LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id LEFT JOIN reddit_subreddits ps ON ps.id = p.subreddit_id
  LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
    LEFT JOIN reddit_subreddits cs ON cs.id = cp.subreddit_id
  LEFT JOIN tweets t ON t.id = q.tweet_id
  LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id`;
const sourceOf = sql`CASE q.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name
  WHEN 'reddit_comment' THEN 'r/' || cs.name WHEN 'chan_post' THEN '4chan/' || ch.board ELSE '@' || t.author END`;

const toCard = (r: CardRow): MapCountryItem => ({
  id: r.id,
  kind: r.kind as MapCountryItem['kind'],
  source: r.source,
  title: r.title,
  summary: r.summary ?? '',
  importance: r.importance,
  publishedAt: new Date(r.published_at).toISOString(),
  ...itemLinks(r.kind, r.url, r.permalink, r.thread_url),
});

// Characters that mean something to LIKE are plain here; the prefix of a source ("r/", "@", "4chan/") is optional.
const like = (s: string) =>
  `%${s
    .trim()
    .replace(/^(r\/|@|4chan\/|\/)/i, '')
    .replace(/\/$/, '')
    .replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// The tables need migration 0015. Until it is run, the page still works and lists nothing, instead of failing: a deploy of the API before
// `db:migrate`, or a developer's machine on an older database. Only this error (42P01, undefined_table) is taken: anything else is real.
let warned = false;
export async function orNone<T>(run: () => Promise<T>, none: T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if ((e as { code?: string }).code !== '42P01') throw e;
    if (!warned)
      console.warn('possibly new: the table item_novelty does not exist yet (migration 0015): nothing is listed');
    warned = true;
    return none;
  }
}

export const dbNovelty: NoveltyStore = {
  list: (q) => orNone(() => listFlagged(q), []),
  listChan: (q) => orNone(() => listChanFlagged(q), []),
};

async function listFlagged(q: NoveltyQuery): Promise<PossiblyNewItem[]> {
  const { share, minImportance, baselineDays } = POSSIBLY_NEW;
  const flagged = await sql<(CardRow & { nearest_id: number | null; similarity: number })[]>`
    WITH base AS (
      SELECT 1 - nv.similarity AS novelty
      FROM item_novelty nv
      JOIN item_embeddings e ON e.item_id = nv.item_id AND e.model = nv.model
      JOIN analyzable_items q ON q.id = nv.item_id
      WHERE nv.similarity IS NOT NULL AND q.state IN ('ready', 'reported') AND q.importance >= ${minImportance}
        AND e.published_at >= now() - make_interval(days => ${baselineDays})
    ), cut AS (SELECT percentile_disc(${1 - share}::float8) WITHIN GROUP (ORDER BY novelty) AS threshold FROM base)
    SELECT ${cardColumns}, nv.nearest_item_id::int AS nearest_id, nv.similarity::float8 AS similarity
    FROM item_novelty nv
    JOIN item_embeddings e ON e.item_id = nv.item_id AND e.model = nv.model
    JOIN analyzable_items q ON q.id = nv.item_id
    ${cardJoins}
    WHERE nv.similarity IS NOT NULL AND q.state IN ('ready', 'reported') AND q.importance >= ${minImportance}
      AND e.published_at >= now() - make_interval(days => ${q.days})
      AND 1 - nv.similarity >= (SELECT threshold FROM cut)
      ${q.kinds ? sql`AND q.kind = ANY(${q.kinds})` : sql``}
      ${q.source ? sql`AND (${sourceOf}) ILIKE ${like(q.source)}` : sql``}
    ORDER BY nv.similarity ASC, e.published_at DESC
    LIMIT ${q.limit}`;
  if (!flagged.length) return [];

  const ids = [...new Set(flagged.flatMap((r) => (r.nearest_id === null ? [] : [r.nearest_id])))];
  const nearest = new Map<number, MapCountryItem>();
  if (ids.length) {
    const rows = await sql<CardRow[]>`
      SELECT ${cardColumns} FROM analyzable_items q ${cardJoins} WHERE q.id = ANY(${ids}::bigint[])`;
    for (const r of rows) nearest.set(r.id, toCard(r));
  }
  return flagged.map((r) => ({
    ...toCard(r),
    similarity: r.similarity,
    nearest: r.nearest_id === null ? null : (nearest.get(r.nearest_id) ?? null),
  }));
}

// The first posts of 4chan threads that nothing earlier resembles (the 'chan' vectors of item_embeddings, written by the novelty worker). The rule is
// like the other list's but without a rating: the top CHAN_NEW.share of the last baselineDays days by novelty. The text is shown as written, which is
// why only analysts reach it.
const EXCERPT = 600;
interface ChanRow {
  id: number;
  board: string;
  subject: string | null;
  text: string | null;
  url: string | null;
  published_at: string;
  similarity: number;
  nearest_id: number | null;
}
async function listChanFlagged(q: ChanNoveltyQuery): Promise<ChanNewItem[]> {
  const { share, baselineDays } = CHAN_NEW;
  const rows = await sql<ChanRow[]>`
    WITH base AS (
      SELECT 1 - nv.similarity AS novelty
      FROM item_novelty nv JOIN item_embeddings e ON e.item_id = nv.item_id AND e.model = nv.model
      WHERE e.pool = 'chan' AND nv.similarity IS NOT NULL AND e.published_at >= now() - make_interval(days => ${baselineDays})
    ), cut AS (SELECT percentile_disc(${1 - share}::float8) WITHIN GROUP (ORDER BY novelty) AS threshold FROM base)
    SELECT q.id::int AS id, ch.board, ch.thread_subject AS subject, left(ch.body, ${EXCERPT}) AS text, ch.url,
           ch.published_at::text AS published_at, nv.similarity::float8 AS similarity, nv.nearest_item_id::int AS nearest_id
    FROM item_novelty nv
    JOIN item_embeddings e ON e.item_id = nv.item_id AND e.model = nv.model
    JOIN analyzable_items q ON q.id = nv.item_id
    JOIN chan_posts ch ON ch.id = q.chan_post_id
    WHERE e.pool = 'chan' AND nv.similarity IS NOT NULL
      AND e.published_at >= now() - make_interval(days => ${q.days})
      AND 1 - nv.similarity >= (SELECT threshold FROM cut)
      ${q.board ? sql`AND ch.board ILIKE ${like(q.board)}` : sql``}
    ORDER BY nv.similarity ASC, e.published_at DESC
    LIMIT ${q.limit}`;
  if (!rows.length) return [];

  const ids = [...new Set(rows.flatMap((r) => (r.nearest_id === null ? [] : [r.nearest_id])))];
  const nearest = new Map<number, NonNullable<ChanNewItem['nearest']>>();
  if (ids.length) {
    const found = await sql<(CardRow & { text: string | null })[]>`
      SELECT ${cardColumns}, left(coalesce(q.summary, ch.body), ${EXCERPT}) AS text
      FROM analyzable_items q ${cardJoins} WHERE q.id = ANY(${ids}::bigint[])`;
    for (const r of found)
      nearest.set(r.id, {
        source: r.source,
        title: r.title,
        text: r.text ?? '',
        url: r.url,
        publishedAt: new Date(r.published_at).toISOString(),
      });
  }
  return rows.map((r) => ({
    id: r.id,
    board: r.board,
    subject: r.subject,
    text: r.text ?? '',
    url: r.url,
    publishedAt: new Date(r.published_at).toISOString(),
    similarity: r.similarity,
    nearest: r.nearest_id === null ? null : (nearest.get(r.nearest_id) ?? null),
  }));
}

// For a server without this store, and for tests that do not care.
export const noNovelty: NoveltyStore = { list: async () => [], listChan: async () => [] };
