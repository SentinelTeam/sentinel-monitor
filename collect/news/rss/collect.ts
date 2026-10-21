// One pass over a list of feeds: fetch each, transform its items, store the rows, print a summary.
import type Parser from 'rss-parser';
import type { NewsArticleInsert } from '../../../store/schema';
import { mapLimited } from '../../_shared/util';
import { save } from '../_shared/save';
import type { Feed } from './feed';

type Result = { feed: string; fetched: number; new: number; error?: string };

type FetchFeed = (feed: Feed) => Promise<Parser.Item[]>;
type ToArticle = (feed: Feed, item: Parser.Item, fetchedAt: Date) => NewsArticleInsert | null;

async function collectOne(feed: Feed, fetchFeed: FetchFeed, toArticle: ToArticle): Promise<Result> {
  const fetchedAt = new Date();
  try {
    const items = await fetchFeed(feed);
    const rows = items
      .map((item) => toArticle(feed, item, fetchedAt))
      .filter((r): r is NewsArticleInsert => r !== null);
    return { feed: feed.name, fetched: rows.length, new: await save(rows) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { feed: feed.name, fetched: 0, new: 0, error: (err.cause?.code ?? err.message).slice(0, 80) };
  }
}

const CONCURRENCY = 6;

// One pass over the feeds: fetch each enabled one, store the new articles, print a table and a summary.
// Each collector passes its own fetch and its own transform.
export async function collectFeeds(feeds: Feed[], fetchFeed: FetchFeed, toArticle: ToArticle): Promise<void> {
  const enabled = feeds.filter((f) => !f.disabled);
  const started = Date.now();
  console.log(
    `${new Date().toISOString()} Collecting ${enabled.length} feeds (${feeds.length - enabled.length} disabled)`,
  );
  const results = await mapLimited(enabled, CONCURRENCY, (feed) => collectOne(feed, fetchFeed, toArticle));
  console.table(results);
  const failed = results.filter((r) => r.error);
  const total = results.reduce((n, r) => n + r.new, 0);
  console.log(`${total} new articles · ${failed.length} feeds failed · ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (results.length > 0 && failed.length === results.length) console.error('Every feed failed: no network?');
}
