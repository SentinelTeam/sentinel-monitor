// Fetch one feed and turn its items into news_articles rows.
import Parser from 'rss-parser';
import type { newsArticles } from '../../store/schema';
import { canonicalUrl, plainText, sha256 } from '../lib/util';
import type { Feed } from './feeds';

export type NewsArticle = typeof newsArticles.$inferInsert;

const parser = new Parser({ timeout: 20_000 });

export async function fetchFeed(feed: Feed): Promise<Parser.Item[]> {
  const res = await fetch(feed.url, { headers: feed.headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const parsed = await parser.parseString(await res.text());
  return parsed.items ?? [];
}

// Feeds don't always send plain strings: some send XML objects, e.g. an Atom author
// { name: ['Aaron Luber'], ... } or an empty guid { $: { isPermaLink: 'false' } }.
// Returns the text inside, or undefined when there is none.
function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (Array.isArray(value)) return text(value[0]);
  if (value && typeof value === 'object') {
    const v = value as { _?: unknown; name?: unknown };
    return text(v._) ?? text(v.name);
  }
  return undefined;
}

// Google Alerts wraps every link in a google.com redirect; the article is its `url` parameter.
function unwrapGoogleAlertsLink(link: string): string {
  try {
    return new URL(link).searchParams.get('url') ?? link;
  } catch {
    return link;
  }
}

// Item date, or the fetch time when it is missing or in the future (some feeds mislabel time zones).
function publishedAt(item: Parser.Item, fetchedAt: Date): Date {
  const date = new Date(item.isoDate ?? item.pubDate ?? NaN);
  if (Number.isNaN(date.getTime()) || date > fetchedAt) return fetchedAt;
  return date;
}

export function toArticle(feed: Feed, item: Parser.Item, fetchedAt: Date): NewsArticle | null {
  const link = text(item.link);
  const title = text(item.title);
  if (!link || !title) return null;

  const isGalerts = feed.origin === 'galerts';
  const url = canonicalUrl(isGalerts ? unwrapGoogleAlertsLink(link) : link);
  // Google Alerts guids identify the alert entry, not the article, so key those by URL.
  const guid = text(item.guid) ?? text((item as { id?: unknown }).id);
  const externalId = !isGalerts && guid ? guid : sha256(url);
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
