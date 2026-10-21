// Read the sitemap and a post's page, and turn a post into a news_articles row. Pure: no network, no database.
import { parseHTML } from 'linkedom';
import { plainText } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';
import { ANTHROPIC_CONFIG } from './config';
import type { PostPage, SitemapEntry } from './types';

const DAY_MS = 86_400_000;
// The description of some posts is the company's boilerplate, not the post's: it says nothing, so it is not kept.
const BOILERPLATE = /^Anthropic is an AI safety and research company/i;

// The entries of the sitemap that are posts of the sections we read (not the section's own index page).
export function parseSitemap(xml: string): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  for (const m of xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>(?:\s*<lastmod>([^<]+)<\/lastmod>)?/g)) {
    const [, loc, lastmod] = m as unknown as [string, string, string | undefined];
    const path = loc.match(/^https:\/\/www\.anthropic\.com\/([a-z-]+)\/([^/?#]+)$/);
    if (!path || !ANTHROPIC_CONFIG.sections.includes(path[1]!) || !lastmod) continue;
    const modified = new Date(lastmod);
    if (Number.isNaN(modified.getTime())) continue;
    out.push({ url: loc, section: path[1]!, slug: path[2]!, modified });
  }
  return out;
}

export const externalId = (e: Pick<SitemapEntry, 'section' | 'slug'>) => `${e.section}/${e.slug}`;

// The pages worth a look: modified within `modifiedWithinDays` of now, and not in the future.
export function candidates(entries: SitemapEntry[], now: Date): SitemapEntry[] {
  const from = now.getTime() - ANTHROPIC_CONFIG.modifiedWithinDays * DAY_MS;
  return entries.filter((e) => e.modified.getTime() >= from && e.modified <= now);
}

// A post's title, description and dates, from the <meta> tags of its <head>. Null when it has no title or no publish date:
// not a post.
export function parsePage(html: string): PostPage | null {
  const { document } = parseHTML(html);
  const meta = (name: string) =>
    document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')?.trim() || null;

  const title = plainText(
    meta('og:title') ?? document.querySelector('title')?.textContent?.replace(/\s*\\\s*Anthropic\s*$/, '') ?? '',
  );
  const published = new Date(meta('article:published_time') ?? '');
  if (!title || Number.isNaN(published.getTime())) return null;

  const description = plainText(meta('og:description') ?? meta('description') ?? '');
  const modified = new Date(meta('article:modified_time') ?? '');
  return {
    title,
    description: description && !BOILERPLATE.test(description) ? description : null,
    published,
    modified: Number.isNaN(modified.getTime()) ? null : modified,
  };
}

// Whether a post was published within `publishedWithinDays` of now, and not in the future.
export const isRecent = (page: PostPage, now: Date) =>
  page.published <= now && page.published.getTime() >= now.getTime() - ANTHROPIC_CONFIG.publishedWithinDays * DAY_MS;

export function toArticle(entry: SitemapEntry, page: PostPage, fetchedAt: Date): NewsArticleInsert {
  return {
    origin: 'anthropic',
    externalId: externalId(entry),
    url: entry.url,
    title: page.title,
    // The description is a sentence or two; the article text service fetches the post and replaces it.
    body: page.description,
    author: null,
    lang: 'en',
    feedTags: ['anthropic', 'ai', 'lab', entry.section],
    publishedAt: page.published,
    collectedAt: fetchedAt,
  };
}
