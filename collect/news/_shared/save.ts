// Store news_articles rows. Shared by every news collector.
import { sql } from 'drizzle-orm';
import { db } from '../../../store/db';
import { newsArticles, type NewsArticleInsert } from '../../../store/schema';
import { chunk } from '../../_shared/util';

const BATCH = 500;

// Same article twice in one batch (possible on Google Alerts): keep one row with both tags.
function mergeDuplicates(rows: NewsArticleInsert[]): NewsArticleInsert[] {
  const byKey = new Map<string, NewsArticleInsert>();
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
export async function save(rows: NewsArticleInsert[]): Promise<number> {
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
