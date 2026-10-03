// Traditional-news collector: fetch every enabled feed once, store new articles, exit.
// Run: pnpm collect:news
import { sql } from 'drizzle-orm';
import { client, db } from '../../store/db';
import { newsArticles } from '../../store/schema';
import { chunk, mapLimited } from '../lib/util';
import { FEEDS, type Feed } from './feeds';
import { fetchFeed, toArticle, type NewsArticle } from './rss';

const CONCURRENCY = 6;
const BATCH = 500;

type Result = { feed: string; fetched: number; new: number; error?: string };

// Same article twice in one batch (possible on Google Alerts): keep one row with both tags.
function mergeDuplicates(rows: NewsArticle[]): NewsArticle[] {
  const byKey = new Map<string, NewsArticle>();
  for (const row of rows) {
    const key = `${row.origin}\u0000${row.externalId}`;
    const seen = byKey.get(key);
    if (seen) seen.feedTags = [...new Set([...(seen.feedTags ?? []), ...(row.feedTags ?? [])])];
    else byKey.set(key, { ...row });
  }
  return [...byKey.values()];
}

// Insert rows; an article already stored is left alone, except that Google Alerts
// adds the new keyword to its feed_tags. Returns how many rows were new.
async function save(rows: NewsArticle[]): Promise<number> {
  let inserted = 0;
  for (const batch of chunk(mergeDuplicates(rows), BATCH)) {
    const result = await db
      .insert(newsArticles)
      .values(batch)
      .onConflictDoUpdate({
        target: [newsArticles.origin, newsArticles.externalId],
        set: {
          feedTags: sql`(SELECT array_agg(DISTINCT t ORDER BY t) FROM unnest(${newsArticles.feedTags} || excluded.feed_tags) AS t)`,
        },
        setWhere: sql`NOT (excluded.feed_tags <@ ${newsArticles.feedTags})`,
      })
      .returning({ isNew: sql<boolean>`xmax = 0` });
    inserted += result.filter((r) => r.isNew).length;
  }
  return inserted;
}

async function collect(feed: Feed): Promise<Result> {
  const fetchedAt = new Date();
  try {
    const items = await fetchFeed(feed);
    const rows = items.map((item) => toArticle(feed, item, fetchedAt)).filter((r): r is NewsArticle => r !== null);
    return { feed: feed.name, fetched: rows.length, new: await save(rows) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { feed: feed.name, fetched: 0, new: 0, error: (err.cause?.code ?? err.message).slice(0, 80) };
  }
}

const enabled = FEEDS.filter((f) => !f.disabled);
const started = Date.now();
console.log(`Collecting ${enabled.length} feeds (${FEEDS.length - enabled.length} disabled)`);

try {
  const results = await mapLimited(enabled, CONCURRENCY, collect);
  console.table(results);
  const failed = results.filter((r) => r.error);
  const total = results.reduce((n, r) => n + r.new, 0);
  console.log(`${total} new articles · ${failed.length} feeds failed · ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (failed.length === results.length) process.exitCode = 1;
} finally {
  await client.end();
}
