// Countries: the leads of a day (docs/designs/early-signals.md). dbCountryLeads reads what analyze/steps/early-signals.ts stored; fileCountryLeads reads a file made by
// analyze/experiments/early-signals-export.ts (the first test run), one list of {date, country, lead}, for a machine without the database's leads.
import { readFileSync } from 'node:fs';
import countries from 'i18n-iso-countries';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { SIGNALS } from '../../analyze/config';
import { CountryEvidence, CountryLead, CountryLeadRelated, CountryLeadsResponse } from './schemas';

export interface CountryLeadsStore {
  /** The leads of one UTC day; with no day, the latest day that has any. */
  day(date?: string): Promise<CountryLeadsResponse>;
}

const Row = z.strictObject({ date: z.string(), country: z.string(), lead: CountryLead });
const File = z.array(Row);

const nameOf = (code: string): string => countries.getName(countries.alpha3ToAlpha2(code) ?? '', 'en') ?? code;

export function groupLeads(rows: z.infer<typeof File>, date?: string, allDates?: string[]): CountryLeadsResponse {
  const dates = allDates ?? [...new Set(rows.map((r) => r.date))].sort();
  const day = date ?? dates.at(-1) ?? '';
  const byCountry = new Map<string, CountryLead[]>();
  for (const r of rows.filter((x) => x.date === day))
    byCountry.set(r.country, [...(byCountry.get(r.country) ?? []), r.lead]);
  const best = (l: CountryLead[]) => Math.max(...l.map((x) => x.importance));
  return {
    date: day,
    dates,
    countries: [...byCountry.entries()]
      .map(([code, leads]) => ({
        code,
        name: nameOf(code),
        leads: [...leads].sort((a, b) => b.importance - a.importance),
      }))
      .sort((a, b) => best(b.leads) - best(a.leads) || a.name.localeCompare(b.name)),
  };
}

// Reads the file at every request, so a new export shows without a restart.
export const fileCountryLeads = (path: string): CountryLeadsStore => ({
  day: async (date) => groupLeads(File.parse(JSON.parse(readFileSync(path, 'utf8'))), date),
});

// For a server with no file and for tests that do not care.
export const noCountryLeads: CountryLeadsStore = {
  day: async (date) => ({ date: date ?? '', dates: [], countries: [] }),
};

// The leads the daily job stored (analyze/steps/early-signals.ts), of the prompt in use, with the report items they add to and the comments behind them.
export const dbCountryLeads: CountryLeadsStore = {
  async day(date) {
    const dates = (
      await sql<
        { day: string }[]
      >`SELECT DISTINCT day::text AS day FROM country_leads WHERE prompt = ${SIGNALS.prompt} ORDER BY 1`
    ).map((r) => r.day);
    const day = date ?? dates.at(-1);
    if (!day) return { date: date ?? '', dates, countries: [] };
    const rows = await sql<
      {
        id: number;
        country: string;
        headline: string;
        summary: string;
        why_it_matters: string;
        importance: number;
        confidence: CountryLead['confidence'];
        coverage: CountryLead['coverage'];
        related_item_ids: number[];
        comment_ids: number[];
      }[]
    >`
      SELECT id::int, country, headline, summary, why_it_matters, importance::int, confidence, coverage,
             related_item_ids::int[] AS related_item_ids, comment_ids::int[] AS comment_ids
      FROM country_leads WHERE prompt = ${SIGNALS.prompt} AND day = ${day}::date ORDER BY country, position`;
    const itemIds = [...new Set(rows.flatMap((r) => r.related_item_ids))];
    const commentIds = [...new Set(rows.flatMap((r) => r.comment_ids))];
    const items = itemIds.length
      ? await sql<{ id: number; title: string | null; summary: string | null; url: string | null }[]>`
          SELECT q.id::int AS id, q.summary,
                 CASE q.kind WHEN 'news_article' THEN n.title WHEN 'reddit_post' THEN p.title WHEN 'reddit_comment' THEN cp.title WHEN 'chan_post' THEN ch.thread_subject END AS title,
                 coalesce(n.url, p.url, c.url, t.url, ch.url) AS url
          FROM analyzable_items q
          LEFT JOIN news_articles n ON n.id = q.news_article_id
          LEFT JOIN reddit_posts p ON p.id = q.reddit_post_id
          LEFT JOIN reddit_comments c ON c.id = q.reddit_comment_id LEFT JOIN reddit_posts cp ON cp.id = c.post_id
          LEFT JOIN tweets t ON t.id = q.tweet_id
          LEFT JOIN chan_posts ch ON ch.id = q.chan_post_id
          WHERE q.id = ANY(${itemIds}::bigint[])`
      : [];
    const comments = commentIds.length
      ? await sql<{ id: number; source: string; url: string | null; excerpt: string }[]>`
          SELECT c.id::int AS id, 'r/' || s.name AS source,
                 coalesce(c.url, CASE WHEN p.permalink IS NOT NULL THEN 'https://www.reddit.com' || p.permalink END) AS url,
                 left(btrim(c.body), 220) AS excerpt
          FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id JOIN reddit_subreddits s ON s.id = p.subreddit_id
          WHERE c.id = ANY(${commentIds}::bigint[])`
      : [];
    const item = new Map(items.map((r) => [r.id, r]));
    const comment = new Map(comments.map((r) => [r.id, r]));
    return groupLeads(
      rows.map((r) => ({
        date: day,
        country: r.country,
        lead: {
          id: `${r.country}-${day}-${r.id}`,
          headline: r.headline,
          summary: r.summary,
          whyItMatters: r.why_it_matters,
          importance: r.importance,
          confidence: r.confidence,
          coverage: r.coverage,
          related: r.related_item_ids
            .map((id) => item.get(id))
            .filter((x): x is NonNullable<typeof x> => !!x)
            .map((x): CountryLeadRelated => ({ id: x.id, title: x.title, summary: x.summary ?? '', url: x.url })),
          evidence: r.comment_ids.map((id) => comment.get(id)).filter((x): x is CountryEvidence => !!x),
        },
      })),
      day,
      dates,
    );
  },
};
