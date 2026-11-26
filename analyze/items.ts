// Reading new items for a run, and the rules stage (no LLM).
import { readFileSync } from 'node:fs';
import { client as sql } from '../store/db';
import { LIMITS, PIPELINE } from './config';
import { isStaleComment } from './lib/age';

export type ItemKind = 'news_article' | 'reddit_post' | 'reddit_comment' | 'tweet' | 'chan_post' | 'forum_comment';

export interface Item {
  key: string; // short id shown to models: n<id>, p<id>, c<id>, t<id>, x<id>
  kind: ItemKind;
  id: number;
  source: string; // feed origin, r/<subreddit> or @<author>
  title: string | null;
  text: string;
  author: string | null;
  lang: string | null;
  publishedAt: Date;
  collectedAt: Date;
  postKey?: string; // comments, and 4chan replies: the post they reply to (a reply: the first post of its thread). A forum comment's post is a news article: n<id>
  postTitle?: string; // comments: that post's title, for context. A 4chan reply: its thread's subject and the start of the first post. A forum comment: the post's title and the start of its text
  isOp?: boolean; // 4chan posts: the first post of its thread (false: a reply)
  quote?: string; // 4chan replies: the start of the post it answers (its >>12345), when that is not the first post
  original?: string; // tweets: the original tweet's id (itself, or the one it retweets)
  unwatched?: boolean; // Reddit posts: from a 'sampled' subreddit, read for the novelty flag only (ruleOut: 'unwatched')
}

// Which column of an exclusive arc (story_items, item_labels) points at this kind of item.
export const ARC_COLUMN: Record<
  ItemKind,
  'news_article_id' | 'reddit_post_id' | 'reddit_comment_id' | 'tweet_id' | 'chan_post_id' | 'forum_comment_id'
> = {
  news_article: 'news_article_id',
  reddit_post: 'reddit_post_id',
  reddit_comment: 'reddit_comment_id',
  tweet: 'tweet_id',
  chan_post: 'chan_post_id',
  forum_comment: 'forum_comment_id',
};
// One letter each: a key's id is read back with slice(1) (stage 1 finds a comment's post that way).
export const KEY_PREFIX: Record<ItemKind, string> = {
  news_article: 'n',
  reddit_post: 'p',
  reddit_comment: 'c',
  tweet: 't',
  chan_post: 'x',
  forum_comment: 'f',
};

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
  is_op?: boolean | null; // only the 4chan query has these two
  quote?: string | null;
  unwatched?: boolean | null; // only the Reddit post query has it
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

// The key letter of the post a comment hangs from: a 4chan thread's first post, a news article (a forum's post), or a Reddit post.
const postKeyPrefix = (kind: ItemKind) =>
  kind === 'chan_post'
    ? KEY_PREFIX.chan_post
    : kind === 'forum_comment'
      ? KEY_PREFIX.news_article
      : KEY_PREFIX.reddit_post;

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
    postKey: r.post_id ? `${postKeyPrefix(r.kind)}${r.post_id}` : undefined,
    postTitle: r.post_title ?? undefined,
    original: r.original ?? undefined,
    isOp: r.kind === 'chan_post' ? r.is_op === true : undefined,
    quote: r.quote ?? undefined,
    unwatched: r.unwatched ? true : undefined,
  };
}

// ── reading items for the queue ─────────────────────────────────────────
// The queue holds identity and state only (analyzable_items); the text is read from the source table here.

// What to select from one kind's table:
//   ids        the items with these ids
//   after      the items with a source id above `after`: none of them can have a row yet, so no join (the cheap, normal case)
// `after: null` starts from the oldest item collected within `lookbackDays`, or after the newest item when there is none
// (a source that has been quiet for longer than the lookback must not have its whole history queued).
type Which = { ids: number[] } | { after: number | null; lookbackDays: number };

// The query of each kind. `cond` picks the rows. No query here joins analyzable_items: finding items with no row is
// done by readUnqueued with explicit lookups, so the plans do not depend on the planner's guesses about a fast-growing table.
// Written out per kind because the table, the columns and the joins differ.
async function selectKind(kind: ItemKind, which: Which, limit: number): Promise<Row[]> {
  const T = {
    news_article: 'n',
    reddit_post: 'p',
    reddit_comment: 'c',
    tweet: 't',
    chan_post: 'ch',
    forum_comment: 'fc',
  } as const;
  const a = sql.unsafe(T[kind]); // a fixed alias from the table above, never user input
  const table = sql.unsafe(
    {
      news_article: 'news_articles',
      reddit_post: 'reddit_posts',
      reddit_comment: 'reddit_comments',
      tweet: 'tweets',
      chan_post: 'chan_posts',
      forum_comment: 'forum_comments',
    }[kind],
  );
  // News is not read while the text service is still working on it.
  const gate = kind === 'news_article' ? sql`AND ${a}.text_status <> 'pending'` : sql``;
  const cond =
    'ids' in which
      ? sql`${a}.id = ANY(${which.ids}::bigint[])`
      : sql`${a}.id > ${which.after ?? sql`coalesce((SELECT min(id) FROM ${table} WHERE collected_at > now() - make_interval(secs => ${which.lookbackDays * 86_400}::double precision)) - 1, (SELECT max(id) FROM ${table}), 0)`} ${gate}`;
  const order = sql`${a}.id`;
  switch (kind) {
    case 'news_article':
      return sql<Row[]>`
        SELECT 'news_article' AS kind, n.id::text, n.origin AS source, n.title, n.body, n.author, n.lang,
               n.published_at::text, n.collected_at::text, NULL AS post_id, NULL AS post_title, NULL AS original
        FROM news_articles n
        WHERE ${cond} ORDER BY ${order} LIMIT ${limit}`;
    case 'reddit_post':
      return sql<Row[]>`
        SELECT 'reddit_post' AS kind, p.id::text, 'r/' || s.name AS source, p.title, p.body, p.author, s.lang,
               p.published_at::text, p.collected_at::text, NULL AS post_id, NULL AS post_title, NULL AS original,
               (s.status = 'sampled') AS unwatched
        FROM reddit_posts p JOIN reddit_subreddits s ON s.id = p.subreddit_id
        WHERE ${cond} ORDER BY ${order} LIMIT ${limit}`;
    case 'reddit_comment':
      return sql<Row[]>`
        SELECT 'reddit_comment' AS kind, c.id::text, 'r/' || s.name AS source, NULL AS title, c.body, c.author, s.lang,
               c.published_at::text, c.collected_at::text, p.id::text AS post_id, p.title AS post_title, NULL AS original
        FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id JOIN reddit_subreddits s ON s.id = p.subreddit_id
            
        WHERE ${cond} ORDER BY ${order} LIMIT ${limit}`;
    case 'tweet':
      return sql<Row[]>`
        SELECT 'tweet' AS kind, t.id::text, '@' || t.author AS source, NULL AS title, t.body, t.author, t.lang,
               t.published_at::text, t.collected_at::text, NULL AS post_id, NULL AS post_title,
               coalesce(t.retweeted_external_id, t.external_id) AS original
        FROM tweets t
        WHERE ${cond} ORDER BY ${order} LIMIT ${limit}`;
    case 'forum_comment':
      // A comment under a forum's post (a news_articles row): read with the post's title and the start of its text, as a 4chan reply
      // is read with its thread. The source is the forum (the post's origin), as for the post itself.
      return sql<Row[]>`
        SELECT 'forum_comment' AS kind, fc.id::text, n.origin AS source, NULL AS title, fc.body, fc.author, n.lang,
               fc.published_at::text, fc.collected_at::text, n.id::text AS post_id,
               nullif(concat_ws(' · ', n.title, left(n.body, ${PIPELINE.forums.postChars})), '') AS post_title, NULL AS original
        FROM forum_comments fc JOIN news_articles n ON n.id = fc.post_id
        WHERE ${cond} ORDER BY ${order} LIMIT ${limit}`;
    case 'chan_post':
      // The first post of a thread has its subject as title. A reply is read with its thread: the subject and the start of the first
      // post (post_title), and the post it answers (quote, from the >>12345 that opens most replies; not when that is the first post,
      // which is already there). Both joins are lookups on the unique external_id ('<board>/<post number>'). No author, ever.
      return sql<Row[]>`
        SELECT 'chan_post' AS kind, ch.id::text, '4chan/' || ch.board AS source,
               CASE WHEN ch.is_op THEN ch.thread_subject END AS title, ch.body, NULL AS author, NULL AS lang,
               ch.published_at::text, ch.collected_at::text, op.id::text AS post_id,
               CASE WHEN NOT ch.is_op THEN nullif(concat_ws(' · ', ch.thread_subject, left(op.body, ${PIPELINE.chan.threadChars})), '') END AS post_title,
               NULL AS original, ch.is_op,
               CASE WHEN NOT ch.is_op AND q.post_no IS DISTINCT FROM ch.thread_no THEN left(q.body, ${PIPELINE.chan.quoteChars}) END AS quote
        FROM chan_posts ch
        LEFT JOIN chan_posts op ON NOT ch.is_op AND op.external_id = ch.board || '/' || ch.thread_no
        LEFT JOIN chan_posts q ON NOT ch.is_op AND q.external_id = ch.board || '/' || (regexp_match(ch.body, '^>>(\\d+)'))[1]
        WHERE ${cond} ORDER BY ${order} LIMIT ${limit}`;
  }
}

// Items of one kind by id, in the shape the stages read.
export async function loadItems(kind: ItemKind, ids: number[]): Promise<Item[]> {
  if (!ids.length) return [];
  return (await selectKind(kind, { ids }, ids.length)).map(rowToItem);
}

// The highest source id of this kind that has a row in analyzable_items: everything above it is new. The unique index on
// each arc column makes this instant. (A scan of the whole window for "items with no row" would read millions of rows on
// every pass, to find nothing.)
async function watermark(kind: ItemKind): Promise<number | null> {
  const col = ARC_COLUMN[kind];
  const [row] = await sql<{ m: string | null }[]>`SELECT max(${sql(col)})::text AS m FROM analyzable_items`;
  return row?.m ? Number(row.m) : null;
}

// How far back the straggler scan looks. A straggler is an item below the watermark that has no row: news that was waiting
// for its text (it can be hours or days later, so news looks the whole lookback: a few thousand rows), or an insert that
// committed out of id order (seconds apart). For the big tables the window is a span of ids, not of time: there is no index
// on collected_at, so a time window would read the whole table on every pass, while ids rise with time and are a range
// scan on the primary key. The spans are about 20 minutes of each source.
const STRAGGLER_ID_SPAN: Record<Exclude<ItemKind, 'news_article'>, number> = {
  reddit_comment: 10_000,
  reddit_post: 3_000,
  tweet: 1_000,
  chan_post: 2_000,
  forum_comment: 1_000,
};

const TABLE: Record<ItemKind, string> = {
  news_article: 'news_articles',
  reddit_post: 'reddit_posts',
  reddit_comment: 'reddit_comments',
  tweet: 'tweets',
  chan_post: 'chan_posts',
  forum_comment: 'forum_comments',
};

// Ids at or below the watermark, in the window, that have no row yet. Plain index lookups (the recent ids, then which of
// them are queued) and a difference in code, so the plan is the same however the planner sees a fast-growing table.
async function stragglerIds(kind: ItemKind, mark: number, lookbackDays: number, limit: number): Promise<number[]> {
  const table = sql.unsafe(TABLE[kind]); // from the fixed map above
  const recent =
    kind === 'news_article'
      ? await sql<{ id: string }[]>`
          SELECT id::text FROM ${table} WHERE collected_at > now() - make_interval(days => ${lookbackDays}) AND id <= ${mark} AND text_status <> 'pending' ORDER BY id`
      : await sql<{ id: string }[]>`
          SELECT id::text FROM ${table} WHERE id <= ${mark} AND id > ${mark - STRAGGLER_ID_SPAN[kind]} ORDER BY id`;
  if (!recent.length) return [];
  const ids = recent.map((r) => Number(r.id));
  const col = ARC_COLUMN[kind];
  const queued = new Set(
    (
      await sql<
        { id: string }[]
      >`SELECT ${sql(col)}::text AS id FROM analyzable_items WHERE ${sql(col)} = ANY(${ids}::bigint[])`
    ).map((r) => Number(r.id)),
  );
  return ids.filter((id) => !queued.has(id)).slice(0, limit);
}

// Items of one kind, oldest first, that have no row in analyzable_items yet and were collected within `lookbackDays`:
// first those above the watermark (a range scan on the primary key), then, if there is room, stragglers below it.
// News is included once the text service is done with it (text_status is not 'pending').
export async function readUnqueued(kind: ItemKind, limit: number, lookbackDays: number): Promise<Item[]> {
  const mark = await watermark(kind);
  const fast = await selectKind(kind, { after: mark, lookbackDays }, limit);
  if (fast.length >= limit || mark === null) return fast.map(rowToItem);
  const late = await stragglerIds(kind, mark, lookbackDays, limit - fast.length);
  const stragglers = late.length ? await selectKind(kind, { ids: late }, late.length) : [];
  return [...stragglers, ...fast].map(rowToItem); // stragglers have the lower ids
}

// ── rules ───────────────────────────────────────────────────────────────

const SKIP_AUTHORS = new Set(['AutoModerator']);
const GONE = new Set(['[deleted]', '[removed]']);
const MIN_CHARS = 25;

// Why an item is skipped before any LLM sees it, or null to keep it.
// `seenOriginals` collects the original tweet of every tweet kept so far in this run: several accounts
// retweeting one tweet would otherwise be triaged and attached once per retweet.
export function ruleOut(item: Item, seenOriginals: Set<string> = new Set(), now: Date = new Date()): string | null {
  if (item.author && SKIP_AUTHORS.has(item.author)) return 'bot author';
  const body = item.text.trim();
  if (!item.title && GONE.has(body)) return 'deleted';
  // A 4chan reply opens with the post it answers (>>12345678): that is a link, not something said.
  const said = item.kind === 'chan_post' ? body.replace(/^(?:>>\d+\s*)+/, '').trim() : body;
  const length = (item.title ?? '').length + (GONE.has(body) ? 0 : said.length);
  if (length < MIN_CHARS) return 'too short';
  // The Reddit collector re-collects old posts, so collected_at says nothing about age (two thirds of the posts analyzed
  // on the first day were more than 3 days old, some from April). Older than a week is not news.
  if (now.getTime() - item.publishedAt.getTime() > PIPELINE.maxItemAgeDays * 86_400_000) return 'stale';
  // A Reddit or forum comment is stale much sooner (PIPELINE.commentMaxAgeHours).
  if (
    (item.kind === 'reddit_comment' || item.kind === 'forum_comment') &&
    isStaleComment(item.publishedAt, now, PIPELINE.commentMaxAgeHours)
  )
    return 'stale';
  if (item.original) {
    if (seenOriginals.has(item.original)) return 'duplicate retweet';
    seenOriginals.add(item.original);
  }
  // Last, so that the reasons above still tell what was wrong with the post. Such a post is not judged by a model; the novelty worker
  // (analyze/steps/novelty.ts) embeds it and hands the most novel ones to stage 1 (docs/designs/unwatched-subreddits.md).
  if (item.unwatched) return 'unwatched';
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
    for (const r of rows)
      out.set(`${KEY_PREFIX[kind]}${r.item_id}`, {
        relevant: r.relevant,
        score: r.score,
        scopes: r.scopes,
        reason: r.reason,
      });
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
