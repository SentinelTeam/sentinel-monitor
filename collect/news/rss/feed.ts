// The pieces of reading a feed that don't depend on which feed it is: the Feed type, a helper for the
// odd XML values feeds contain, and the builder that turns a feed item into a news_articles row.
// Pure code: no database, so the probe can import it. Storing is in collect.ts.
import type Parser from 'rss-parser';
import { plainText } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';

export interface Feed {
  name: string;
  url: string;
  origin: string; // stored in news_articles.origin
  tags: string[]; // stored in news_articles.feed_tags: what the feed publishes, not a routing decision
  lang?: string; // ISO code when the feed is not in English
  headers?: Record<string, string>;
  disabled?: string; // why it is not fetched; the collector skips it
  identity?: 'google-alerts'; // set when the feed's links and ids are not normal; see rss/transform.ts
  utcOffset?: string; // '+08:00': the feed writes its dates as a bare local time with no time zone ('2026-10-14 22:06:06'), in this one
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

// A date and a time with no time zone: '2026-10-14 22:06:06'.
const BARE_LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/;

// The item's own date, or null when it has none. A bare local time is read in the feed's own zone (`feed.utcOffset`), from the raw text of the date: rss-parser's `isoDate` reads it
// in the time zone of the machine, which is UTC on the server and something else on a laptop, and wrong either way.
// The probe uses this too, so that what it shows is what is stored.
export function itemDate(feed: Feed, item: Parser.Item): Date | null {
  const bare = feed.utcOffset ? item.pubDate?.trim().match(BARE_LOCAL_TIME) : null;
  const date = bare
    ? new Date(`${bare[1]}T${bare[2]}${feed.utcOffset}`)
    : new Date(item.isoDate ?? item.pubDate ?? NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

function publishedAt(feed: Feed, item: Parser.Item, fetchedAt: Date): Date {
  const date = itemDate(feed, item);
  return !date || date > fetchedAt ? fetchedAt : date;
}

// What each collector decides about an item: the article's clean URL and the id that identifies it.
// `link` is the item's link and `guid` its guid or id, when it has one.
export type Identify = (link: string, guid: string | undefined) => { url: string; externalId: string };

// Build a news_articles row from a feed item, or null when it has no link or no title.
export function itemToArticle(
  feed: Feed,
  item: Parser.Item,
  fetchedAt: Date,
  identify: Identify,
): NewsArticleInsert | null {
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
    publishedAt: publishedAt(feed, item, fetchedAt),
    collectedAt: fetchedAt,
  };
}
