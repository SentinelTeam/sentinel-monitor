// Reading new items for a run, and the rules stage (no LLM).
import { readFileSync } from 'node:fs';
import { client as sql } from '../store/db';
import { LIMITS } from './config';

export type ItemKind = 'news_article' | 'reddit_post' | 'reddit_comment' | 'tweet';

export interface Item {
  key: string; // short id shown to models: n<id>, p<id>, c<id>
  kind: ItemKind;
  id: number;
  source: string; // feed origin, r/<subreddit> or @<author>
  title: string | null;
  text: string;
  author: string | null;
  lang: string | null;
  publishedAt: Date;
  collectedAt: Date;
  postKey?: string; // comments: the post they reply to
  postTitle?: string; // comments: that post's title, for context
  original?: string; // tweets: the original tweet's id (itself, or the one it retweets)
}

// Which column of an exclusive arc (story_items, item_labels) points at this kind of item.
export const ARC_COLUMN: Record<ItemKind, 'news_article_id' | 'reddit_post_id' | 'reddit_comment_id' | 'tweet_id'> = {
  news_article: 'news_article_id',
  reddit_post: 'reddit_post_id',
  reddit_comment: 'reddit_comment_id',
  tweet: 'tweet_id',
};
export const KEY_PREFIX: Record<ItemKind, string> = { news_article: 'n', reddit_post: 'p', reddit_comment: 'c', tweet: 't' };

export const clip = (s: string | null | undefined, n = LIMITS.itemChars) =>
  !s ? '' : s.length > n ? `${s.slice(0, n)}…` : s;

export function loadPrompt(name: string, vars: Record<string, string> = {}): string {
  let text = readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), 'utf8');
  for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{{${k}}}`, v);
  return text;
}

// Raw rows come back with timestamps as text (see collect/reddit/jobs/posts.ts), hence the ::text and new Date().
interface Row {
  kind: ItemKind;
  id: string;
  source: string;
  title: string | null;
  body: string | null;
  author: string | null;
  lang: string | null;
  published_at: string;
  collected_at: string;
  post_id: string | null;
  post_title: string | null;
  original: string | null;
}

// Everything collected in (since, until], oldest first, at most `limit` items.
export async function readItems(since: Date, until: Date, limit: number): Promise<Item[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM (
      SELECT 'news_article' AS kind, id::text, origin AS source, title, body, author, lang,
             published_at::text, collected_at::text, NULL AS post_id, NULL AS post_title, NULL AS original
      FROM news_articles
      -- A news row is read once the text service has looked at it, and counts from that moment, not from collection.
      WHERE text_status <> 'pending'
        AND coalesce(text_ready_at, collected_at) > ${since.toISOString()}::timestamptz AND coalesce(text_ready_at, collected_at) <= ${until.toISOString()}::timestamptz
      UNION ALL
      SELECT 'reddit_post', p.id::text, 'r/' || s.name, p.title, p.body, p.author, s.lang,
             p.published_at::text, p.collected_at::text, NULL, NULL, NULL
      FROM reddit_posts p JOIN reddit_subreddits s ON s.id = p.subreddit_id
      WHERE p.collected_at > ${since.toISOString()}::timestamptz AND p.collected_at <= ${until.toISOString()}::timestamptz
      UNION ALL
      SELECT 'reddit_comment', c.id::text, 'r/' || s.name, NULL, c.body, c.author, s.lang,
             c.published_at::text, c.collected_at::text, p.id::text, p.title, NULL
      FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id JOIN reddit_subreddits s ON s.id = p.subreddit_id
      WHERE c.collected_at > ${since.toISOString()}::timestamptz AND c.collected_at <= ${until.toISOString()}::timestamptz
      UNION ALL
      SELECT 'tweet', t.id::text, '@' || t.author, NULL, t.body, t.author, t.lang,
             t.published_at::text, t.collected_at::text, NULL, NULL, coalesce(t.retweeted_external_id, t.external_id)
      FROM tweets t
      WHERE t.collected_at > ${since.toISOString()}::timestamptz AND t.collected_at <= ${until.toISOString()}::timestamptz
    ) items
    ORDER BY collected_at, kind, id
    LIMIT ${limit}`;
  return rows.map(rowToItem);
}

function rowToItem(r: Row): Item {
  return {
    key: `${KEY_PREFIX[r.kind]}${r.id}`,
    kind: r.kind,
    id: Number(r.id),
    source: r.source,
    title: r.title,
    text: r.body ?? '',
    author: r.author,
    lang: r.lang,
    publishedAt: new Date(r.published_at),
    collectedAt: new Date(r.collected_at),
    postKey: r.post_id ? `p${r.post_id}` : undefined,
    postTitle: r.post_title ?? undefined,
    original: r.original ?? undefined,
  };
}

// ── reading items for the queue ─────────────────────────────────────────
// The queue holds identity and state only (analyzable_items); the text is read from the source table here.

// What to select from one kind's table: the items with these ids, or the ones with no row in analyzable_items yet.
type Which = { ids: number[] } | { unqueued: { lookbackDays: number } };

const ids_ = (w: Which) => ('ids' in w ? w.ids : []);

// The query of each kind. `cond` picks the rows; every query LEFT JOINs analyzable_items (q) so "no row yet" is one test.
async function selectKind(kind: ItemKind, which: Which, limit: number): Promise<Row[]> {
  const byIds = 'ids' in which;
  const days = byIds ? 0 : which.unqueued.lookbackDays;
  switch (kind) {
    case 'news_article':
      return sql<Row[]>`
        SELECT 'news_article' AS kind, n.id::text, n.origin AS source, n.title, n.body, n.author, n.lang,
               n.published_at::text, n.collected_at::text, NULL AS post_id, NULL AS post_title, NULL AS original
        FROM news_articles n LEFT JOIN analyzable_items q ON q.news_article_id = n.id
        WHERE ${byIds ? sql`n.id = ANY(${ids_(which)}::bigint[])` : sql`q.id IS NULL AND n.text_status <> 'pending' AND n.collected_at > now() - make_interval(days => ${days})`}
        ORDER BY n.collected_at LIMIT ${limit}`;
    case 'reddit_post':
      return sql<Row[]>`
        SELECT 'reddit_post' AS kind, p.id::text, 'r/' || s.name AS source, p.title, p.body, p.author, s.lang,
               p.published_at::text, p.collected_at::text, NULL AS post_id, NULL AS post_title, NULL AS original
        FROM reddit_posts p JOIN reddit_subreddits s ON s.id = p.subreddit_id LEFT JOIN analyzable_items q ON q.reddit_post_id = p.id
        WHERE ${byIds ? sql`p.id = ANY(${ids_(which)}::bigint[])` : sql`q.id IS NULL AND p.collected_at > now() - make_interval(days => ${days})`}
        ORDER BY p.collected_at LIMIT ${limit}`;
    case 'reddit_comment':
      return sql<Row[]>`
        SELECT 'reddit_comment' AS kind, c.id::text, 'r/' || s.name AS source, NULL AS title, c.body, c.author, s.lang,
               c.published_at::text, c.collected_at::text, p.id::text AS post_id, p.title AS post_title, NULL AS original
        FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id JOIN reddit_subreddits s ON s.id = p.subreddit_id
             LEFT JOIN analyzable_items q ON q.reddit_comment_id = c.id
        WHERE ${byIds ? sql`c.id = ANY(${ids_(which)}::bigint[])` : sql`q.id IS NULL AND c.collected_at > now() - make_interval(days => ${days})`}
        ORDER BY c.collected_at LIMIT ${limit}`;
    case 'tweet':
      return sql<Row[]>`
        SELECT 'tweet' AS kind, t.id::text, '@' || t.author AS source, NULL AS title, t.body, t.author, t.lang,
               t.published_at::text, t.collected_at::text, NULL AS post_id, NULL AS post_title,
               coalesce(t.retweeted_external_id, t.external_id) AS original
        FROM tweets t LEFT JOIN analyzable_items q ON q.tweet_id = t.id
        WHERE ${byIds ? sql`t.id = ANY(${ids_(which)}::bigint[])` : sql`q.id IS NULL AND t.collected_at > now() - make_interval(days => ${days})`}
        ORDER BY t.collected_at LIMIT ${limit}`;
  }
}

// Items of one kind by id, in the shape the stages read.
export async function loadItems(kind: ItemKind, ids: number[]): Promise<Item[]> {
  if (!ids.length) return [];
  return (await selectKind(kind, { ids }, ids.length)).map(rowToItem);
}

// Items of one kind collected in the last `lookbackDays` that have no row in analyzable_items yet, oldest first.
// News is included once the text service is done with it (text_status is not 'pending').
export async function readUnqueued(kind: ItemKind, limit: number, lookbackDays: number): Promise<Item[]> {
  return (await selectKind(kind, { unqueued: { lookbackDays } }, limit)).map(rowToItem);
}

// ── rules ───────────────────────────────────────────────────────────────

const SKIP_AUTHORS = new Set(['AutoModerator']);
const GONE = new Set(['[deleted]', '[removed]']);
const MIN_CHARS = 25;

// Why an item is skipped before any LLM sees it, or null to keep it.
// `seenOriginals` collects the original tweet of every tweet kept so far in this run: several accounts
// retweeting one tweet would otherwise be triaged and attached once per retweet.
export function ruleOut(item: Item, seenOriginals: Set<string> = new Set()): string | null {
  if (item.author && SKIP_AUTHORS.has(item.author)) return 'bot author';
  const body = item.text.trim();
  if (!item.title && GONE.has(body)) return 'deleted';
  const length = (item.title ?? '').length + (GONE.has(body) ? 0 : body.length);
  if (length < MIN_CHARS) return 'too short';
  if (item.original) {
    if (seenOriginals.has(item.original)) return 'duplicate retweet';
    seenOriginals.add(item.original);
  }
  return null;
}

// ── work earlier runs already did ───────────────────────────────────────
// A failed run leaves labels and attachments behind and doesn't move the window, so the next run
// reads the same items again. These let it reuse that work instead of paying for it twice.

interface PriorLabel {
  relevant: boolean;
  score: number;
  scopes: string[];
  reason: string;
}

const byKind = (items: Item[]) => {
  const m = new Map<ItemKind, Item[]>();
  for (const i of items) m.set(i.kind, [...(m.get(i.kind) ?? []), i]);
  return m;
};

// The most recent label of each item, from any earlier run.
export async function priorLabels(items: Item[]): Promise<Map<string, PriorLabel>> {
  const out = new Map<string, PriorLabel>();
  for (const [kind, list] of byKind(items)) {
    const col = ARC_COLUMN[kind];
    const rows = await sql<(PriorLabel & { item_id: string })[]>`
      SELECT DISTINCT ON (${sql(col)}) ${sql(col)}::text AS item_id, relevant, score, scopes, reason
      FROM item_labels WHERE ${sql(col)} = ANY(${list.map((i) => i.id)}::bigint[])
      ORDER BY ${sql(col)}, labeled_at DESC`;
    for (const r of rows) out.set(`${KEY_PREFIX[kind]}${r.item_id}`, { relevant: r.relevant, score: r.score, scopes: r.scopes, reason: r.reason });
  }
  return out;
}

// Keys of the items that are already in a story.
export async function attachedKeys(items: Item[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const [kind, list] of byKind(items)) {
    const col = ARC_COLUMN[kind];
    const rows = await sql<{ item_id: string }[]>`
      SELECT DISTINCT ${sql(col)}::text AS item_id FROM story_items WHERE ${sql(col)} = ANY(${list.map((i) => i.id)}::bigint[])`;
    for (const r of rows) out.add(`${KEY_PREFIX[kind]}${r.item_id}`);
  }
  return out;
}
