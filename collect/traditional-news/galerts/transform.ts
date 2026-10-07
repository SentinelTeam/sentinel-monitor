// Turn Google Alerts items into news_articles rows. Two things differ from a normal feed:
// - every link is wrapped in a google.com redirect, and the article's URL is its `url` parameter;
// - the guid identifies the alert entry, not the article, so the id comes from the article's URL.
// The same article often arrives from several alerts (different keywords); _shared/save.ts merges their tags.
import type Parser from 'rss-parser';
import { canonicalUrl, sha256 } from '../../_shared/util';
import { type Feed, itemToArticle } from '../_shared/feed';
import type { NewsArticleInsert } from '../../../store/schema';

function unwrapGoogleAlertsLink(link: string): string {
  try {
    return new URL(link).searchParams.get('url') ?? link;
  } catch {
    return link;
  }
}

export function toArticle(feed: Feed, item: Parser.Item, fetchedAt: Date): NewsArticleInsert | null {
  return itemToArticle(feed, item, fetchedAt, (link) => {
    const url = canonicalUrl(unwrapGoogleAlertsLink(link));
    return { url, externalId: sha256(url) };
  });
}
