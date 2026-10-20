// The map: the countries the analysis found items about, over the last days (GET /map, GET /map/:code in api/app.ts). Only items that passed
// stage 2 count (states ready and reported: the ones the digests are made of), and a country is one of an item's scopes ("country:IRN",
// set by stage 1). The period is by when the item entered the analysis, which is within hours of its collection: no join is needed to count.
import countries from 'i18n-iso-countries';
import { client as sql } from '../store/db';
import { itemLinks } from '../analyze/steps/report';
import type { MapCountry, MapCountryItem } from './contract';
import { tagLabel } from './tags';

export interface MapStore {
  countries(days: number): Promise<MapCountry[]>;
  items(code: string, days: number, limit: number): Promise<MapCountryItem[]>;
}

// The map draws countries by their ISO number (the outlines' ids); the analysis tags them by their three letters.
const numeric = (alpha3: string): string | null => countries.alpha3ToNumeric(alpha3) ?? null;

export const dbMap: MapStore = {
  async countries(days) {
    const rows = await sql<{ code: string; items: number; important: number }[]>`
      SELECT substr(s, 9) AS code, count(*)::int AS items, (count(*) FILTER (WHERE importance >= 7))::int AS important
      FROM analyzable_items, unnest(scopes) AS s
      WHERE state IN ('ready', 'reported') AND enqueued_at >= now() - make_interval(days => ${days}) AND s LIKE 'country:%'
      GROUP BY 1 ORDER BY items DESC, code`;
    return rows.map((r) => ({ code: r.code, numeric: numeric(r.code), name: tagLabel(`country:${r.code}`), items: r.items, important: r.important }));
  },

  async items(code, days, limit) {
    const rows = await sql<{ id: number; kind: string; source: string; title: string | null; summary: string | null; importance: number; url: string | null; permalink: string | null; published_at: string }[]>`
      SELECT q.id::int AS id, q.kind, q.summary, q.importance::int AS importance,
             CASE q.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name
                         WHEN 'reddit_comment' THEN 'r/' || cs.name WHEN 'chan_post' THEN '4chan/' || ch.board ELSE '@' || t.author END AS source,
             CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title
                         WHEN 'chan_post' THEN ch.thread_subject END AS title,
             coalesce(n.url, p.url, c.url, t.url, ch.url) AS url, p.permalink,
             coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at)::text AS published_at
      FROM analyzable_items q
      LEFT JOIN news_articles n ON n.id = q.news_article_id
      LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id LEFT JOIN reddit_subreddits ps ON ps.id = p.subreddit_id
      LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
        LEFT JOIN reddit_subreddits cs ON cs.id = cp.subreddit_id
      LEFT JOIN tweets t ON t.id = q.tweet_id
      LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
      WHERE q.state IN ('ready', 'reported') AND q.enqueued_at >= now() - make_interval(days => ${days}) AND ${`country:${code}`} = ANY(q.scopes)
      ORDER BY q.importance DESC, q.enqueued_at DESC
      LIMIT ${limit}`;
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as MapCountryItem['kind'],
      source: r.source,
      title: r.title,
      summary: r.summary ?? '',
      importance: r.importance,
      publishedAt: new Date(r.published_at).toISOString(),
      ...itemLinks(r.kind, r.url, r.permalink),
    }));
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noMap: MapStore = { countries: async () => [], items: async () => [] };
