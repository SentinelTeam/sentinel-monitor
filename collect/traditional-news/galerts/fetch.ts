// Download one RSS/Atom feed and parse it into raw items.
import Parser from 'rss-parser';
import type { Feed } from '../_shared/feed';

const parser = new Parser({ timeout: 20_000 });

export async function fetchFeed(feed: Feed): Promise<Parser.Item[]> {
  const res = await fetch(feed.url, { headers: feed.headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const parsed = await parser.parseString(await res.text());
  return parsed.items ?? [];
}
