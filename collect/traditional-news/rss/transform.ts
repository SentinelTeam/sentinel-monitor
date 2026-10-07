// Turn parsed feed items into news_articles rows.
import type Parser from 'rss-parser';
import { canonicalUrl, sha256 } from '../../_shared/util';
import { type Feed, itemToArticle } from '../_shared/feed';
import type { NewsArticle } from '../_shared/types';

// Normal feeds: the guid identifies the item; with no usable guid, a hash of the clean URL does.
export function toArticle(feed: Feed, item: Parser.Item, fetchedAt: Date): NewsArticle | null {
  return itemToArticle(feed, item, fetchedAt, (link, guid) => {
    const url = canonicalUrl(link);
    return { url, externalId: guid ?? sha256(url) };
  });
}
