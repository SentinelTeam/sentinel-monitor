// Read the front page into article links, and turn a link into a news_articles row. Pure: no network, no database.
import { parseHTML } from 'linkedom';
import { plainText } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';
import { GMW_CONFIG } from './config';
import type { GmwLink } from './types';

const ARTICLE_PATH = /^\/(\d{4}-\d{2})\/(\d{2})\/content_(\d+)\.htm$/;

// The articles of the military section that the page links to, once each, with the first title the page gives them.
// A link can appear several times, with a picture (no text) or a headline; links to other sections (news.gmw.cn) are not ours.
export function parseFrontPage(html: string): GmwLink[] {
  const { document } = parseHTML(html);
  const base = new URL(GMW_CONFIG.frontPageUrl);
  const found = new Map<string, GmwLink>();
  for (const a of document.querySelectorAll('a[href]')) {
    let url: URL;
    try {
      url = new URL(a.getAttribute('href') ?? '', base);
    } catch {
      continue;
    }
    if (url.hostname !== base.hostname) continue;
    const m = url.pathname.match(ARTICLE_PATH);
    if (!m) continue;
    const [, month, day, id] = m as unknown as [string, string, string, string];
    const title = plainText(a.textContent ?? '');
    const known = found.get(id);
    if (known && (known.title || !title)) continue;
    found.set(id, { id, url: `${base.origin}${url.pathname}`, title, day: `${month}-${day}` });
  }
  return [...found.values()];
}

// The first start of the day, in Beijing, that is still within `maxAgeDays` of `now`.
function cutoff(now: Date): Date {
  const beijingNow = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
  const start = new Date(`${beijingNow}T00:00:00${GMW_CONFIG.utcOffset}`);
  return new Date(start.getTime() - (GMW_CONFIG.maxAgeDays - 1) * 86_400_000);
}

const published = (link: GmwLink) => new Date(`${link.day}T00:00:00${GMW_CONFIG.utcOffset}`);

// Links with a title that are dated within the last `maxAgeDays` (Beijing days), and not in the future.
export function recent(links: GmwLink[], now: Date): GmwLink[] {
  const from = cutoff(now);
  return links.filter((l) => l.title && published(l) >= from && published(l) <= now);
}

export function toArticle(link: GmwLink, fetchedAt: Date): NewsArticleInsert {
  return {
    origin: 'gmw',
    externalId: link.id,
    url: link.url,
    title: link.title,
    // No text from the front page: the article text service fetches it.
    body: null,
    author: null,
    lang: 'zh',
    feedTags: ['gmw', 'china', 'military', 'state-media'],
    // The url's date is the Beijing day; the page gives no time.
    publishedAt: published(link),
    collectedAt: fetchedAt,
  };
}
