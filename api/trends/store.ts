// The trends: how many kept items each topic had, week by week (GET /trends). Only items that passed stage 2 count (states ready and
// reported: the ones the digests are made of), and a topic is one of an item's scopes, so an item about two topics counts in both.
// A week is by when the item was published, in UTC, like the map's period (not when the analysis took it in: a catch-up would put a week's
// items in the wrong week). That takes a join to the source tables, over the kept items only, and enqueued_at (never before the
// publication) bounds how many are read.
import { TOPIC_SCOPES } from '../../analyze/config';
import { client as sql } from '../../store/db';
import { remember } from '../lib/remember';
import type { TrendRow } from './weeks';

export interface TrendsStore {
  // The counts of the weeks from the Monday `from` up to, not including, the day `to`.
  counts(from: string, to: string): Promise<TrendRow[]>;
}

// The count reads every kept item of the period, and the page is open to anyone: one count is kept for an hour (the hour is in the key,
// so the next hour asks again; an item that arrives late shows then).
const kept = remember<TrendRow[]>(4);

export const dbTrends: TrendsStore = {
  counts: (from, to) =>
    kept(`${from}/${to}/${new Date().toISOString().slice(0, 13)}`, async () => {
      const rows = await sql<TrendRow[]>`
        WITH kept AS (
          SELECT q.importance, q.scopes,
                 coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at, fc.published_at) AS published_at
          FROM analyzable_items q
          LEFT JOIN news_articles n ON n.id = q.news_article_id
          LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id
          LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id
          LEFT JOIN tweets t ON t.id = q.tweet_id
          LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
          LEFT JOIN forum_comments fc ON fc.id = q.forum_comment_id
          WHERE q.state IN ('ready', 'reported') AND q.importance IS NOT NULL
            AND q.enqueued_at >= ${from}::timestamp AT TIME ZONE 'UTC')
        SELECT to_char(date_trunc('week', k.published_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS week,
               s AS topic, k.importance::int AS importance, count(*)::int AS items
        FROM kept k CROSS JOIN LATERAL unnest(k.scopes) AS s
        WHERE k.published_at >= ${from}::timestamp AT TIME ZONE 'UTC' AND k.published_at < ${to}::timestamp AT TIME ZONE 'UTC'
          AND s = ANY(${Object.keys(TOPIC_SCOPES)})
        GROUP BY 1, 2, 3`;
      return [...rows];
    }),
};

export const noTrends: TrendsStore = { counts: async () => [] };
