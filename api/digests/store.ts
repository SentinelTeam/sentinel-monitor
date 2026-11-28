// Where the digests (the daily reports of items) come from: the digests table, written by analyze/steps/report.ts.
// A date can have several rows (a report made again for a past day); the newest is the one shown.
import { client as sql } from '../../store/db';
import { HN_PERMALINK_SQL, itemLinks } from '../../analyze/lib/links';
import { hnThreads, lackThread, withThread } from '../lib/hn-threads';
import { tagLabel } from '../lib/tags';
import type { Digest, DigestKept, DigestSummary, KeptItem } from './schemas';

export interface DigestStore {
  list(limit?: number): Promise<DigestSummary[]>;
  // `date` is YYYY-MM-DD, or "latest" for the newest date that has a report. Null when there is none.
  get(date: string): Promise<Digest | null>;
  // The items kept in the day of that report that are not in it (see KeptItem). Null when there is no report for the date.
  kept(date: string): Promise<DigestKept | null>;
}

const KEPT_MAX = 2000; // a day leaves out a few hundred; this only stops a runaway answer

interface Row {
  id: number;
  date: string;
  created_at: string;
  content: Digest['report'];
}

const iso = (t: string) => new Date(t).toISOString();

// The names of the scopes a list of items carries.
export const scopeLabels = (items: { scopes: string[] }[]): Record<string, string> =>
  Object.fromEntries([...new Set(items.flatMap((i) => i.scopes))].map((s) => [s, tagLabel(s)]));

const toDigest = (r: Row): Digest => ({
  id: r.id,
  date: r.date,
  createdAt: iso(r.created_at),
  report: r.content,
  scopeLabels: scopeLabels(Object.values(r.content.items)),
});

export const toSummary = (d: Digest): DigestSummary => ({
  id: d.id,
  date: d.date,
  createdAt: d.createdAt,
  items: d.report.counts.items,
  points: d.report.counts.points,
  sections: d.report.counts.sections,
  summary: d.report.summary,
});

export const dbDigests: DigestStore = {
  async list(limit = 60) {
    // Only the counts and the summary are pulled out of the report in SQL: a whole report is hundreds of KB, and the list has up to 60.
    const rows = await sql<(Omit<DigestSummary, 'createdAt'> & { created_at: string })[]>`
      SELECT DISTINCT ON (date) id::int, date::text, created_at::text,
        (content #>> '{counts,items}')::int AS items,
        (content #>> '{counts,points}')::int AS points,
        (content #>> '{counts,sections}')::int AS sections,
        content ->> 'summary' AS summary
      FROM digests ORDER BY date DESC, id DESC LIMIT ${limit}`;
    return rows.map(({ created_at, ...r }) => ({ ...r, createdAt: iso(created_at) }));
  },
  async get(date) {
    const [row] =
      date === 'latest'
        ? await sql<
            Row[]
          >`SELECT id::int, date::text, created_at::text, content FROM digests ORDER BY date DESC, id DESC LIMIT 1`
        : await sql<
            Row[]
          >`SELECT id::int, date::text, created_at::text, content FROM digests WHERE date = ${date}::date ORDER BY id DESC LIMIT 1`;
    if (!row) return null;
    // A report stored before Hacker News items had a link to their discussion gets it here (lib/hn-threads.ts).
    const threads = await hnThreads(lackThread(row.content.items));
    if (threads.size === 0) return toDigest(row);
    const items = Object.fromEntries(
      Object.entries(row.content.items).map(([id, it]) => [id, withThread(it, threads.get(id))]),
    );
    return toDigest({ ...row, content: { ...row.content, items } });
  },
  // "The day of the report" is its window, by when the analysis took the item in (enqueued_at): that is what the index
  // analyzable_items_claim_idx (state, kind, enqueued_at) reads, so the query touches a few hundred rows of a table of millions.
  // The names (source, title) are worked out as analyze/steps/report.ts does for the items of a report.
  async kept(date) {
    const [d] =
      date === 'latest'
        ? await sql<{ id: number; date: string; start: string; end: string }[]>`
            SELECT id::int, date::text, content #>> '{window,start}' AS start, content #>> '{window,end}' AS end
            FROM digests ORDER BY date DESC, id DESC LIMIT 1`
        : await sql<{ id: number; date: string; start: string; end: string }[]>`
            SELECT id::int, date::text, content #>> '{window,start}' AS start, content #>> '{window,end}' AS end
            FROM digests WHERE date = ${date}::date ORDER BY id DESC LIMIT 1`;
    if (!d) return null;
    const rows = await sql<
      (Omit<KeptItem, 'url' | 'discussionUrl' | 'publishedAt' | 'reportDate' | 'summary' | 'reason'> & {
        url: string | null;
        permalink: string | null;
        published_at: string;
        report_date: string | null;
        summary: string | null;
        reason: string | null;
      })[]
    >`
      SELECT q.id::text AS id, q.kind, q.summary, q.importance::int AS importance, q.reason_2 AS reason, q.scopes, r.date::text AS report_date,
             CASE q.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name
                         WHEN 'reddit_comment' THEN 'r/' || cs.name WHEN 'chan_post' THEN '4chan/' || ch.board
                         WHEN 'forum_comment' THEN fp.origin ELSE '@' || t.author END AS source,
             CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title
                         WHEN 'chan_post' THEN ch.thread_subject WHEN 'forum_comment' THEN fp.title END AS title,
             coalesce(n.url, p.url, c.url, t.url, ch.url, fc.url) AS url, coalesce(p.permalink, ${sql.unsafe(HN_PERMALINK_SQL)}) AS permalink,
             coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at, fc.published_at)::text AS published_at
      FROM analyzable_items q
      LEFT JOIN digests r ON r.id = q.report_id
      LEFT JOIN news_articles n ON n.id = q.news_article_id
      LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id LEFT JOIN reddit_subreddits ps ON ps.id = p.subreddit_id
      LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
        LEFT JOIN reddit_subreddits cs ON cs.id = cp.subreddit_id
      LEFT JOIN tweets t ON t.id = q.tweet_id
      LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
      LEFT JOIN forum_comments fc ON fc.id = q.forum_comment_id LEFT JOIN news_articles fp ON fp.id = fc.post_id
      WHERE q.state IN ('ready', 'reported')
        AND q.kind IN ('news_article', 'reddit_post', 'reddit_comment', 'tweet', 'chan_post', 'forum_comment')
        AND q.enqueued_at >= ${d.start}::timestamptz AND q.enqueued_at < ${d.end}::timestamptz
        AND q.report_id IS DISTINCT FROM ${d.id}
        AND q.importance IS NOT NULL
      ORDER BY q.importance DESC, published_at DESC, q.id DESC
      LIMIT ${KEPT_MAX}`;
    return {
      date: d.date,
      scopeLabels: scopeLabels(rows),
      items: rows.map(({ url, permalink, published_at, report_date, summary, reason, ...r }) => ({
        ...r,
        ...itemLinks(r.kind, url, permalink),
        publishedAt: iso(published_at),
        summary: summary ?? '',
        ...(reason ? { reason } : {}),
        reportDate: report_date,
      })),
    };
  },
};

// For a server without this store, and for tests that do not care.
export const noDigests: DigestStore = { list: async () => [], get: async () => null, kept: async () => null };
