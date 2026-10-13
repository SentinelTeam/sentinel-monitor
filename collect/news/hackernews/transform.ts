// Turn an Algolia hit into a news_articles row. Pure: no network and no database.
import { canonicalUrl, plainText } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';
import type { HnHit } from './types';

export const discussionUrl = (id: string) => `https://news.ycombinator.com/item?id=${id}`;

// Null when the hit has no id or title. A story without a link (Ask HN, Launch HN) gets its HN page as the url.
export function toArticle(hit: HnHit, fetchedAt: Date): NewsArticleInsert | null {
  const title = plainText(hit.title ?? '');
  if (!hit.objectID || !title) return null;

  const published = new Date(hit.created_at_i * 1000);
  const text = hit.story_text ? plainText(hit.story_text) : '';
  return {
    origin: 'hn',
    externalId: hit.objectID,
    url: hit.url ? canonicalUrl(hit.url) : discussionUrl(hit.objectID),
    title,
    // Only the post's own text. For a link story the body stays empty and the article text service fetches the page.
    body: text || null,
    author: hit.author ?? null,
    lang: null,
    feedTags: ['hackernews', 'tech'],
    publishedAt: Number.isNaN(published.getTime()) || published > fetchedAt ? fetchedAt : published,
    collectedAt: fetchedAt,
  };
}
