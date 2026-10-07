// Turn parsed feed items into news_articles rows.
import type Parser from 'rss-parser';
import { canonicalUrl, sha256 } from '../../_shared/util';
import { type Feed, type Identify, itemToArticle } from './feed';
import type { NewsArticleInsert } from '../../../store/schema';

// Normal feeds: the guid identifies the item; with no usable guid, a hash of the clean URL does.
const normal: Identify = (link, guid) => {
  const url = canonicalUrl(link);
  return { url, externalId: guid ?? sha256(url) };
};

// Google Alerts wraps every link in a google.com redirect, and the article is its `url` parameter.
// Its guid identifies the alert entry, not the article, so the id comes from the article's URL.
// (The same article often arrives from several alerts; _shared/save.ts merges their tags.)
function unwrapGoogleAlertsLink(link: string): string {
  try {
    return new URL(link).searchParams.get('url') ?? link;
  } catch {
    return link;
  }
}

const googleAlerts: Identify = (link) => {
  const url = canonicalUrl(unwrapGoogleAlertsLink(link));
  return { url, externalId: sha256(url) };
};

export function toArticle(feed: Feed, item: Parser.Item, fetchedAt: Date): NewsArticleInsert | null {
  return itemToArticle(feed, item, fetchedAt, feed.identity === 'google-alerts' ? googleAlerts : normal);
}
