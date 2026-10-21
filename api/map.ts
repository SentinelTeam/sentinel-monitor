// The map: the countries the analysis found items about, over the last days, and how severe each is (api/map-level.ts) (GET /map, GET
// /map/:code in api/app.ts). Only items that passed
// stage 2 count (states ready and reported: the ones the digests are made of), and a country is one of an item's scopes ("country:IRN",
// set by stage 1). The period is by when the item was published (not when the analysis took it in: a catch-up or a backfill would put a week's
// items in the wrong week). That takes a join to the five source tables, but only over the items that passed stage 2, and enqueued_at (never
// before the publication) bounds how many are read.
import countries from 'i18n-iso-countries';
import { client as sql } from '../store/db';
import { itemLinks } from '../analyze/steps/report';
import type { MapCountry, MapCountryItem } from './contract';
import { levelOf, recentDays } from './map-level';
import { tagLabel } from './tags';

export interface MapStore {
  countries(days: number): Promise<MapCountry[]>;
  items(code: string, days: number, limit: number): Promise<MapCountryItem[]>;
}

// The map draws countries by their ISO number (the outlines' ids); the analysis tags them by their three letters.
const numeric = (alpha3: string): string | null => countries.alpha3ToNumeric(alpha3) ?? null;

// The joins that tell when an item was published, whatever its kind, and the date itself.
const sources = sql`
  LEFT JOIN news_articles n ON n.id = q.news_article_id
  LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id
  LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id
  LEFT JOIN tweets t ON t.id = q.tweet_id
  LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id`;
const published = sql`coalesce(n.published_at, p.published_at, c.published_at, t.published_at, ch.published_at)`;

export const dbMap: MapStore = {
  async countries(days) {
    const rows = await sql<{ code: string; items: number; max_importance: number; rated9: number; sources: number; headline: string | null }[]>`
      WITH kept AS (
        SELECT substr(s, 9) AS country, q.importance AS imp, ${published} AS published_at,
               -- an independent source: the outlet of a news link, a subreddit, an account, a board
               CASE q.kind WHEN 'news_article' THEN regexp_replace(lower(coalesce(substring(n.url from '://([^/]+)'), n.origin)), '^www\.', '')
                           WHEN 'reddit_post' THEN 'r/' || ps.name WHEN 'reddit_comment' THEN 'r/' || cs.name
                           WHEN 'chan_post' THEN '4chan/' || ch.board ELSE '@' || t.author END AS source,
               coalesce(CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title
                                    WHEN 'chan_post' THEN ch.thread_subject END, left(q.summary, 140)) AS headline
        FROM analyzable_items q
        ${sources}
        LEFT JOIN reddit_subreddits ps ON ps.id = p.subreddit_id
        LEFT JOIN reddit_posts cp ON cp.id = c.post_id LEFT JOIN reddit_subreddits cs ON cs.id = cp.subreddit_id
        CROSS JOIN LATERAL unnest(q.scopes) AS s
        WHERE q.state IN ('ready', 'reported') AND q.enqueued_at >= now() - make_interval(days => ${days}) AND s LIKE 'country:%')
      SELECT country AS code, count(*)::int AS items, max(imp)::int AS max_importance,
             (count(*) FILTER (WHERE imp >= 9))::int AS rated9,
             (count(DISTINCT source) FILTER (WHERE imp >= 9 AND published_at >= now() - make_interval(days => ${recentDays(days)})))::int AS sources,
             (array_agg(headline ORDER BY imp DESC, published_at DESC))[1] AS headline
      FROM kept
      WHERE published_at >= now() - make_interval(days => ${days})
      GROUP BY 1 ORDER BY items DESC, code`;
    return rows.map((r) => ({
      code: r.code,
      numeric: numeric(r.code),
      name: tagLabel(`country:${r.code}`),
      items: r.items,
      level: levelOf({ maxImportance: r.max_importance, rated9: r.rated9, sources: r.sources }),
      maxImportance: r.max_importance,
      sources: r.sources,
      headline: r.headline,
    }));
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
      WHERE q.state IN ('ready', 'reported') AND q.enqueued_at >= now() - make_interval(days => ${days}) AND ${published} >= now() - make_interval(days => ${days})
        AND ${`country:${code}`} = ANY(q.scopes)
      ORDER BY q.importance DESC, ${published} DESC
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
