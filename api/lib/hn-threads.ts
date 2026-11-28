// A Hacker News item is the article somebody submitted; its discussion is on Hacker News. A report made since this was added stores
// the link to the discussion (analyze/lib/links.ts, itemLinks); for the reports stored before, it is added here when one is read:
// the story's id is not in the report, so it is asked of the database for that report's Hacker News items (a handful a day).
import { client as sql } from '../../store/db';
import { HN_THREAD } from '../../analyze/lib/links';

type Linked = { source: string; url: string | null; discussionUrl?: string | null };

// The Hacker News items that have no discussion link yet: their keys (analyzable_items.id as text).
export const lackThread = (items: Record<string, Linked | undefined>): string[] =>
  Object.entries(items).flatMap(([id, it]) => (it?.source === 'hn' && !it.discussionUrl ? [id] : []));

// The discussion of each of those items, by the item's key.
export async function hnThreads(itemIds: string[]): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const rows = await sql<{ id: string; external_id: string }[]>`
    SELECT q.id::text AS id, n.external_id FROM analyzable_items q JOIN news_articles n ON n.id = q.news_article_id
    WHERE q.id = ANY(${itemIds}::bigint[]) AND n.origin = 'hn'`;
  return new Map(rows.map((r) => [r.id, HN_THREAD + r.external_id]));
}

// The item with its discussion link, unless it has one or is the discussion itself (an Ask HN: its address is its Hacker News page).
export function withThread<I extends Linked>(item: I, thread: string | undefined): I {
  return thread && !item.discussionUrl && item.url !== thread ? { ...item, discussionUrl: thread } : item;
}
