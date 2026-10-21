// The map: the countries the analysis found items about, over the last days, and how severe each is (api/map-level.ts) (GET /map, GET
// /map/:code in api/app.ts). Only items that passed
// stage 2 count (states ready and reported: the ones the digests are made of), and a country is one of an item's scopes ("country:IRN",
// set by stage 1). The period is by when the item was published (not when the analysis took it in: a catch-up or a backfill would put a week's
// items in the wrong week). That takes a join to the five source tables, but only over the items that passed stage 2, and enqueued_at (never
// before the publication) bounds how many are read.
import countries from 'i18n-iso-countries';
import { client as sql } from '../store/db';
import { itemLinks } from '../analyze/steps/report';
import type { MapCountry, MapCountryItem, MapPlace } from './contract';
import { levelOf, recentDays } from './map-level';
import { placeKey, splitPlaceKey } from './map-place';
import { tagLabel } from './tags';

export interface MapStore {
  countries(days: number): Promise<MapCountry[]>;
  // `place`: only the items that say what happens at that place (api/map-place.ts).
  items(code: string, days: number, limit: number, place?: string | null): Promise<MapCountryItem[]>;
  // The places the items of the country name, the most named first.
  places(code: string, days: number, limit: number): Promise<MapPlace[]>;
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

// The places need migration 0011 (docs/designs/map-places.md). Until it is run, the map still works and names no places, instead of every click
// on a country failing: a deploy of the API before `db:migrate`, or a developer's machine on an older database. Only this error (42P01,
// undefined_table) is taken: anything else is a real failure.
let warned = false;
export async function orNoPlaces<T>(run: () => Promise<T[]>): Promise<T[]> {
  try {
    return await run();
  } catch (e) {
    if ((e as { code?: string }).code !== '42P01') throw e;
    if (!warned) console.warn('map: the table item_places does not exist yet (migration 0011): no places are named');
    warned = true;
    return [];
  }
}

export const dbMap: MapStore = {
  async countries(days) {
    const rows = await sql<
      {
        code: string;
        items: number;
        max_importance: number;
        rated9: number;
        sources: number;
        headline: string | null;
      }[]
    >`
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

  async items(code, days, limit, place = null) {
    const at = place ? splitPlaceKey(place) : null;
    const query = () => sql<
      {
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
      }[]
    >`
      SELECT q.id::int AS id, q.kind, q.summary, q.importance::int AS importance,
             CASE q.kind WHEN 'news_article' THEN n.origin WHEN 'reddit_post' THEN 'r/' || ps.name
                         WHEN 'reddit_comment' THEN 'r/' || cs.name WHEN 'chan_post' THEN '4chan/' || ch.board ELSE '@' || t.author END AS source,
             CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title
                         WHEN 'chan_post' THEN ch.thread_subject END AS title,
             coalesce(n.url, p.url, c.url, t.url, ch.url) AS url, p.permalink, cp.url AS thread_url,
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
        ${at ? sql`AND EXISTS (SELECT 1 FROM item_places ip WHERE ip.item_id = q.id AND ip.role = 'event' AND ip.kind = ${at.kind} AND ip.name_key = ${at.nameKey})` : sql``}
      ORDER BY q.importance DESC, ${published} DESC
      LIMIT ${limit}`;
    // Only a filter by place needs item_places: the plain list does not touch it.
    const rows = at ? await orNoPlaces(query) : await query();
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as MapCountryItem['kind'],
      source: r.source,
      title: r.title,
      summary: r.summary ?? '',
      importance: r.importance,
      publishedAt: new Date(r.published_at).toISOString(),
      ...itemLinks(r.kind, r.url, r.permalink, r.thread_url),
    }));
  },

  async places(code, days, limit) {
    // The same items the panel lists (kept, published in the period, tagged with the country), and the places they say something happens at.
    const query = () => sql<
      {
        kind: MapPlace['kind'];
        name_key: string;
        name: string;
        country: string;
        items: number;
        max_importance: number;
      }[]
    >`
      SELECT ip.kind, ip.name_key, mode() WITHIN GROUP (ORDER BY ip.name) AS name,
             coalesce(mode() WITHIN GROUP (ORDER BY ip.country) FILTER (WHERE ip.country <> ''), '') AS country,
             count(DISTINCT q.id)::int AS items, max(q.importance)::int AS max_importance
      FROM item_places ip
      JOIN analyzable_items q ON q.id = ip.item_id
      ${sources}
      WHERE ip.role = 'event' AND q.state IN ('ready', 'reported') AND q.enqueued_at >= now() - make_interval(days => ${days})
        AND ${published} >= now() - make_interval(days => ${days}) AND ${`country:${code}`} = ANY(q.scopes)
      GROUP BY ip.kind, ip.name_key
      ORDER BY items DESC, max_importance DESC, name
      LIMIT ${limit}`;
    const rows = await orNoPlaces(query);
    return rows.map((r) => ({
      key: placeKey(r.kind, r.name_key),
      name: r.name,
      kind: r.kind,
      country: r.country,
      items: r.items,
      maxImportance: r.max_importance,
    }));
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noMap: MapStore = { countries: async () => [], items: async () => [], places: async () => [] };
