// Browsing what we store: the items of every source in one list, newest first (GET /items, api/app.ts). A read-only view of the source
// tables, not of the analysis: it shows an item whether or not it was ever judged. One query per kind, each cut at `limit` by its own
// published_at index, then merged, so a day of Reddit comments (hundreds of thousands) is not read to show fifty.
import { client as sql } from '../store/db';
import { KEY_PREFIX, type ItemKind } from '../analyze/items';
import { itemLinks } from '../analyze/steps/report';
import type { BrowseItem } from './contract';

export interface ItemQuery {
  kinds: ItemKind[];
  source?: string; // part of the feed, subreddit, account or board; the prefix ("r/", "@", "4chan/") is optional
  list?: string; // tweets only: the accounts of this list
  q?: string; // part of the title or the text
  since: Date;
  before?: Date; // published at or before (to the millisecond, which is all a time in JSON has): the way to the next, older page; the last item of the page before comes again
  limit: number;
}

export interface ItemStore {
  items(q: ItemQuery): Promise<BrowseItem[]>;
}

interface Row {
  kind: ItemKind;
  id: string;
  source: string;
  title: string | null;
  body: string | null;
  author: string | null;
  context: string | null;
  url: string | null;
  permalink: string | null;
  published_at: string;
  lang: string | null;
}

// Characters that mean something to LIKE are plain here.
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const bare = (s: string) =>
  s
    .trim()
    .replace(/^(r\/|@|4chan\/|\/)/i, '')
    .replace(/\/$/, '');

export const dbItems: ItemStore = {
  async items(q) {
    const pat = q.q ? like(q.q.trim()) : null;
    const src = q.source ? like(bare(q.source)) : null;
    const since = q.since.toISOString();
    const before = q.before?.toISOString();
    const L = q.limit;
    const range = (col: ReturnType<typeof sql.unsafe>) =>
      sql`${col} >= ${since}::timestamptz ${before ? sql`AND ${col} < ${before}::timestamptz + interval '1 millisecond'` : sql``}`;

    const branch = (kind: ItemKind) => {
      switch (kind) {
        case 'news_article':
          return sql`(SELECT 'news_article' AS kind, n.id::text AS id, n.origin AS source, n.title, left(n.body, 1500) AS body, n.author,
                 NULL::text AS context, n.url, NULL::text AS permalink, n.published_at, n.lang
            FROM news_articles n
            WHERE ${range(sql.unsafe('n.published_at'))} ${pat ? sql`AND (n.title ILIKE ${pat} OR n.body ILIKE ${pat})` : sql``}
              ${src ? sql`AND n.origin ILIKE ${src}` : sql``}
            ORDER BY n.published_at DESC, n.id DESC LIMIT ${L})`;
        case 'reddit_post':
          return sql`(SELECT 'reddit_post' AS kind, p.id::text AS id, 'r/' || s.name AS source, p.title, left(p.body, 1500) AS body, p.author,
                 NULL::text AS context, p.url, p.permalink, p.published_at, s.lang
            FROM reddit_posts p JOIN reddit_subreddits s ON s.id = p.subreddit_id
            WHERE ${range(sql.unsafe('p.published_at'))} ${pat ? sql`AND (p.title ILIKE ${pat} OR p.body ILIKE ${pat})` : sql``}
              ${src ? sql`AND s.name ILIKE ${src}` : sql``}
            ORDER BY p.published_at DESC, p.id DESC LIMIT ${L})`;
        case 'reddit_comment':
          return sql`(SELECT 'reddit_comment' AS kind, c.id::text AS id, 'r/' || s.name AS source, NULL::text AS title, left(c.body, 1500) AS body, c.author,
                 p.title AS context, c.url, p.permalink, c.published_at, s.lang
            FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id JOIN reddit_subreddits s ON s.id = p.subreddit_id
            WHERE ${range(sql.unsafe('c.published_at'))} ${pat ? sql`AND c.body ILIKE ${pat}` : sql``}
              ${src ? sql`AND s.name ILIKE ${src}` : sql``}
            ORDER BY c.published_at DESC, c.id DESC LIMIT ${L})`;
        case 'tweet':
          return sql`(SELECT 'tweet' AS kind, t.id::text AS id, '@' || coalesce(t.author, a.username) AS source, NULL::text AS title, left(t.body, 1500) AS body, t.author,
                 CASE WHEN t.is_retweet THEN 'retweeted by @' || a.username END AS context, t.url, NULL::text AS permalink, t.published_at, t.lang
            FROM tweets t JOIN twitter_accounts a ON a.id = t.account_id
            WHERE ${range(sql.unsafe('t.published_at'))} ${pat ? sql`AND t.body ILIKE ${pat}` : sql``}
              ${src ? sql`AND a.username ILIKE ${src}` : sql``} ${q.list ? sql`AND ${q.list} = ANY(a.lists)` : sql``}
            ORDER BY t.published_at DESC, t.id DESC LIMIT ${L})`;
        case 'forum_comment':
          return sql`(SELECT 'forum_comment' AS kind, fc.id::text AS id, n.origin AS source, NULL::text AS title, left(fc.body, 1500) AS body, fc.author,
                 n.title AS context, fc.url, NULL::text AS permalink, fc.published_at, n.lang
            FROM forum_comments fc JOIN news_articles n ON n.id = fc.post_id
            WHERE ${range(sql.unsafe('fc.published_at'))} ${pat ? sql`AND fc.body ILIKE ${pat}` : sql``}
              ${src ? sql`AND n.origin ILIKE ${src}` : sql``}
            ORDER BY fc.published_at DESC, fc.id DESC LIMIT ${L})`;
        case 'chan_post':
          return sql`(SELECT 'chan_post' AS kind, ch.id::text AS id, '4chan/' || ch.board AS source,
                 CASE WHEN ch.is_op THEN ch.thread_subject END AS title, left(ch.body, 1500) AS body, NULL::text AS author,
                 CASE WHEN NOT ch.is_op THEN ch.thread_subject END AS context, ch.url, NULL::text AS permalink, ch.published_at, NULL::text AS lang
            FROM chan_posts ch
            WHERE ${range(sql.unsafe('ch.published_at'))} ${pat ? sql`AND (ch.body ILIKE ${pat} OR ch.thread_subject ILIKE ${pat})` : sql``}
              ${src ? sql`AND ch.board ILIKE ${src}` : sql``}
            ORDER BY ch.published_at DESC, ch.id DESC LIMIT ${L})`;
      }
    };

    const branches = q.kinds.map(branch);
    if (!branches.length) return [];
    const union = branches.reduce((all, next) => sql`${all} UNION ALL ${next}`);
    // A broad search over a big table can take long: stop it, and let the caller say "narrow it" (error code 57014).
    const rows = await sql.begin(async (tx) => {
      await tx`SET LOCAL statement_timeout = '15s'`;
      return tx<Row[]>`SELECT * FROM (${union}) u ORDER BY published_at DESC, kind, id::bigint DESC LIMIT ${L}`;
    });
    return rows.map((r) => ({
      key: `${KEY_PREFIX[r.kind]}${r.id}`,
      kind: r.kind,
      source: r.source,
      title: r.title,
      body: r.body,
      author: r.author,
      context: r.context,
      url: itemLinks(r.kind, r.kind === 'reddit_comment' ? (r.url ?? r.permalink) : r.url, r.permalink).url,
      publishedAt: new Date(r.published_at).toISOString(),
      lang: r.lang,
    }));
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noItems: ItemStore = { items: async () => [] };
