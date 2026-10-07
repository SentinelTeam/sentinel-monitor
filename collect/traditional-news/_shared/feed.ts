// Code shared by the collectors that read RSS/Atom feeds: rss/ and galerts/.
import Parser from 'rss-parser';
import { mapLimited, plainText } from '../../_shared/util';
import { save } from './save';
import type { NewsArticle } from './types';

export interface Feed {
  name: string;
  url: string;
  origin: string; // stored in news_articles.origin
  tags: string[]; // stored in news_articles.feed_tags: what the feed publishes, not a routing decision
  lang?: string; // ISO code when the feed is not in English
  headers?: Record<string, string>;
  disabled?: string; // why it is not fetched; the collector skips it
}

const parser = new Parser({ timeout: 20_000 });

// Download one feed and parse it into raw items. Throws on any failure.
export async function fetchFeed(feed: Feed): Promise<Parser.Item[]> {
  const res = await fetch(feed.url, { headers: feed.headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const parsed = await parser.parseString(await res.text());
  return parsed.items ?? [];
}

// Feeds don't always send plain strings: some send XML objects, e.g. an Atom author
// { name: ['Aaron Luber'], ... } or an empty guid { $: { isPermaLink: 'false' } }.
// Returns the text inside, or undefined when there is none.
export function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (Array.isArray(value)) return text(value[0]);
  if (value && typeof value === 'object') {
    const v = value as { _?: unknown; name?: unknown };
    return text(v._) ?? text(v.name);
  }
  return undefined;
}

// Item date, or the fetch time when it is missing or in the future (some feeds mislabel time zones).
function publishedAt(item: Parser.Item, fetchedAt: Date): Date {
  const date = new Date(item.isoDate ?? item.pubDate ?? NaN);
  if (Number.isNaN(date.getTime()) || date > fetchedAt) return fetchedAt;
  return date;
}

// What each collector decides about an item: the article's clean URL and the id that identifies it.
// `link` is the item's link and `guid` its guid or id, when it has one.
export type Identify = (link: string, guid: string | undefined) => { url: string; externalId: string };

// Build a news_articles row from a feed item, or null when it has no link or no title.
export function itemToArticle(feed: Feed, item: Parser.Item, fetchedAt: Date, identify: Identify): NewsArticle | null {
  const link = text(item.link);
  const title = text(item.title);
  if (!link || !title) return null;

  const guid = text(item.guid) ?? text((item as { id?: unknown }).id);
  const { url, externalId } = identify(link, guid);
  const body = plainText(item.contentSnippet ?? item.content ?? '');

  return {
    origin: feed.origin,
    externalId,
    url,
    title: plainText(title),
    body: body || null,
    author: text(item.creator) ?? text((item as { author?: unknown }).author) ?? null,
    lang: feed.lang ?? null,
    feedTags: feed.tags,
    publishedAt: publishedAt(item, fetchedAt),
    collectedAt: fetchedAt,
  };
}

type Result = { feed: string; fetched: number; new: number; error?: string };

async function collectOne(
  feed: Feed,
  toArticle: (feed: Feed, item: Parser.Item, fetchedAt: Date) => NewsArticle | null,
): Promise<Result> {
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

const CONCURRENCY = 6;

// One pass over the feeds: fetch each enabled one, store the new articles, print a table and a summary.
export async function collectFeeds(
  feeds: Feed[],
  toArticle: (feed: Feed, item: Parser.Item, fetchedAt: Date) => NewsArticle | null,
): Promise<void> {
  const enabled = feeds.filter((f) => !f.disabled);
  const started = Date.now();
  console.log(`${new Date().toISOString()} Collecting ${enabled.length} feeds (${feeds.length - enabled.length} disabled)`);
  const results = await mapLimited(enabled, CONCURRENCY, (feed) => collectOne(feed, toArticle));
  console.table(results);
  const failed = results.filter((r) => r.error);
  const total = results.reduce((n, r) => n + r.new, 0);
  console.log(`${total} new articles · ${failed.length} feeds failed · ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (results.length > 0 && failed.length === results.length) console.error('Every feed failed: no network?');
}
