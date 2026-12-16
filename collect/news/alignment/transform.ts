// Read the posts a page lists, and turn a post into a news_articles row. Pure: no network, no database.
import { parseHTML } from 'linkedom';
import { plainText } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';
import { ALIGNMENT_CONFIG } from './config';
import type { CardSelectors, Page, Post } from './types';

const DAY_MS = 86_400_000;

// OpenAI's pages show only the first 20 posts of each list as HTML, and the reports are sorted by the date of the incident, so a
// new report about an old incident may not be among them. The whole list is in the data the page carries for its scripts:
// self.__next_f.push([1,"… \"items\":[{\"title\":…,\"href\":…,\"description\":…,\"date\":\"2026-12-09\",…"]).
export function parseOpenai(html: string, pageUrl: string): Post[] {
  let data = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g))
    data += JSON.parse(m[1]!) as string;

  const out: Post[] = [];
  const text = String.raw`"((?:[^"\\]|\\.)*)"`;
  const item = new RegExp(
    `\\{"title":${text},"href":${text},"external":[^,]*,"description":${text},"date":"(\\d{4}-\\d{2}-\\d{2})"`,
    'g',
  );
  for (const m of data.matchAll(item)) {
    const [title, href, description] = [m[1]!, m[2]!, m[3]!].map((s) => JSON.parse(`"${s}"`) as string);
    const url = new URL(href!, pageUrl);
    // openai.com/index/… posts are in OpenAI's news feed, which rss/ reads.
    if (url.hostname === 'openai.com' && url.pathname.startsWith('/index/')) continue;
    out.push({
      url: url.href,
      title: plainText(title!),
      // "$undefined" is how the page writes a missing value.
      description: description!.startsWith('$') ? null : plainText(description!) || null,
      published: new Date(m[4]!),
    });
  }
  return out;
}

// The end of a month written as "December 2026", or now if it is not over: the date of a post whose page gives only the month.
function monthDate(text: string | null | undefined, now: Date): Date | null {
  const month = new Date(`1 ${text?.trim()} UTC`);
  if (Number.isNaN(month.getTime())) return null;
  const end = Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1) - 1000;
  return new Date(Math.min(end, now.getTime()));
}

// Anthropic's pages are a list of cards under month headings. A report's card says the day ("Published December 15, 2026"); an
// article's says nothing, so its date is the time we first see it, or the end of its month if that is over.
export function parseAnthropic(html: string, pageUrl: string, now: Date): Post[] {
  const { document } = parseHTML(html);
  const out: Post[] = [];
  let month: Date | null = null;
  for (const el of document.querySelectorAll('.toc .date, .toc a.note')) {
    if (el.classList.contains('date')) {
      month = monthDate(el.textContent, now);
      continue;
    }
    const href = el.getAttribute('href');
    const title = plainText(el.querySelector('h3')?.textContent ?? '');
    const day = el.querySelector('.meta')?.textContent?.match(/Published\s+(\w+ \d{1,2}, \d{4})/)?.[1];
    const published = day ? new Date(`${day} UTC`) : month;
    if (!href || !title || !published || Number.isNaN(published.getTime())) continue;
    const url = new URL(href, pageUrl);
    // The oldest entries link to arXiv and to anthropic.com, which have collectors of their own.
    if (url.hostname !== new URL(pageUrl).hostname) continue;
    out.push({
      url: url.href,
      title,
      description: plainText(el.querySelector('.description')?.textContent ?? '') || null,
      published,
    });
  }
  return out;
}

// Anthropic's system cards: a table of the model, the month and a link to a PDF.
export function parseAnthropicCards(html: string, pageUrl: string, now: Date): Post[] {
  const { document } = parseHTML(html);
  const out: Post[] = [];
  for (const row of document.querySelectorAll('[role="row"]')) {
    const [model, month] = [...row.querySelectorAll('[role="cell"]')].map((c) => plainText(c.textContent ?? ''));
    const href = row.querySelector('a')?.getAttribute('href');
    const published = monthDate(month, now);
    if (!model || !href || !published) continue;
    out.push({
      url: new URL(href, pageUrl).href,
      title: `${model} System Card`,
      description: `Anthropic published the system card of ${model}: its capabilities, safety evaluations and deployment decisions.`,
      published,
      pdf: true,
    });
  }
  return out;
}

// A page whose list is one element per post, with the parts in the same places in each.
export function parseCards(html: string, pageUrl: string, cards: CardSelectors, now: Date): Post[] {
  const { document } = parseHTML(html);
  const out: Post[] = [];
  for (const card of document.querySelectorAll(cards.card)) {
    const part = (selector: string) => plainText(card.querySelector(selector)?.textContent ?? '');
    const href = card.querySelector('a[href]:not([href^="#"])')?.getAttribute('href');
    const title = part(cards.title);
    // "Dec 9, 2026", "09 December 2026", or only "December 2026".
    const date = part(cards.date);
    const day = date.match(/[A-Z][a-z]+ \d{1,2}, \d{4}|\d{1,2} [A-Z][a-z]+ \d{4}/)?.[0];
    const published = day ? new Date(`${day} UTC`) : monthDate(date.match(/[A-Z][a-z]+ \d{4}/)?.[0], now);
    if (!href || !title || !published || Number.isNaN(published.getTime())) continue;
    out.push({ url: new URL(href, pageUrl).href, title, description: part(cards.description) || null, published });
  }
  return out;
}

export function parsePage(page: Page, html: string, now: Date): Post[] {
  switch (page.format) {
    case 'openai':
      return parseOpenai(html, page.url);
    case 'anthropic':
      return parseAnthropic(html, page.url, now);
    case 'anthropic-cards':
      return parseAnthropicCards(html, page.url, now);
    case 'cards':
      return parseCards(html, page.url, page.cards, now);
  }
}

// Whether a post was published within `publishedWithinDays` of now.
export const isRecent = (post: Post, now: Date) =>
  post.published.getTime() >= now.getTime() - ALIGNMENT_CONFIG.publishedWithinDays * DAY_MS;

export function toArticle(page: Page, post: Post, fetchedAt: Date): NewsArticleInsert {
  const url = new URL(post.url);
  return {
    origin: page.origin,
    // The path, without the slash or index.html that some links have and others do not. OpenAI's older notices share one page
    // and differ by their #fragment.
    externalId: url.pathname.replace(/^\//, '').replace(/\/(index\.html)?$/, '') + url.hash,
    url: post.url,
    title: post.title,
    // The description is a sentence or two; the article text service fetches the post and replaces it.
    body: post.description,
    author: null,
    lang: 'en',
    feedTags: page.tags,
    publishedAt: post.published,
    collectedAt: fetchedAt,
    ...(post.pdf && { textStatus: 'kept' as const, textReadyAt: fetchedAt }),
  };
}
