// How fresh each collector's last stored item is, for `make status`. A collector can run, poll and report no failures while storing
// nothing (the Twitter collector did for 17 hours on 2026-10-09): the one thing that shows it is that no new row has appeared.
import { client as sql } from '../../store/db';

// How long without a new row is too long. Generous on purpose: a warning that is always on gets ignored.
export const COLLECTORS = [
  { name: 'reddit comments', maxMinutes: 30 },
  { name: 'reddit posts', maxMinutes: 60 },
  { name: 'news', maxMinutes: 180 },
  { name: 'tweets', maxMinutes: 180 },
] as const;

export type CollectorName = (typeof COLLECTORS)[number]['name'];

export const ageText = (minutes: number) =>
  minutes < 90
    ? `${Math.round(minutes)} min`
    : minutes < 48 * 60
      ? `${(minutes / 60).toFixed(1)} h`
      : `${Math.round(minutes / 1440)} d`;

// "reddit comments 2 min · tweets 8.1 h STALE (expected within 3 h)"
export function describe(last: Date | null, now: Date, name: CollectorName): { text: string; stale: boolean } {
  const max = COLLECTORS.find((c) => c.name === name)!.maxMinutes;
  if (!last) return { text: `${name} none ever STALE`, stale: true };
  const minutes = (now.getTime() - last.getTime()) / 60_000;
  const stale = minutes > max;
  return { text: `${name} ${ageText(minutes)}${stale ? ` STALE (expected within ${ageText(max)})` : ''}`, stale };
}

// The newest row of each source. Each looks only at the latest ids (a range of the primary key), so it is quick on big tables.
export async function lastCollected(): Promise<Record<CollectorName, Date | null>> {
  const one = async (query: Promise<{ last: string | null }[]>) => {
    const [row] = await query;
    return row?.last ? new Date(row.last) : null;
  };
  return {
    'reddit comments': await one(
      sql`SELECT max(collected_at)::text AS last FROM reddit_comments WHERE id > (SELECT max(id) - 3000 FROM reddit_comments)`,
    ),
    'reddit posts': await one(
      sql`SELECT max(collected_at)::text AS last FROM reddit_posts WHERE id > (SELECT max(id) - 3000 FROM reddit_posts)`,
    ),
    news: await one(
      sql`SELECT max(collected_at)::text AS last FROM news_articles WHERE id > (SELECT max(id) - 500 FROM news_articles)`,
    ),
    tweets: await one(
      sql`SELECT max(collected_at)::text AS last FROM tweets WHERE id > (SELECT max(id) - 500 FROM tweets)`,
    ),
  };
}
