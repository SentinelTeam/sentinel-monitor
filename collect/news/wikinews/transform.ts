// Read a day page's wikitext into events, and turn an event into a news_articles row. Pure: no network, no database.
import { canonicalUrl, plainText, sha256 } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';
import { WIKINEWS_CONFIG } from './config';
import { MONTHS } from './fetch';
import type { WikiEvent, WikiSource } from './types';

const MAX_TITLE = 200;

// A source link is `[https://example.com/a (Reuters)]`, sometimes without the name.
const SOURCE_LINK = /\[(https?:\/\/[^\s\]]+)(?:\s+([^\]]*))?\]/g;

// Wiki markup to plain text: [[page|shown]] -> shown, [[page]] -> page, '' and ''' removed, templates and tags removed.
export function cleanWikitext(raw: string): string {
  return plainText(
    raw
      .replace(/\{\{[^{}]*\}\}/g, ' ')
      .replace(/\[\[(?:File|Image|Category):[^\]]*\]\]/gi, ' ')
      .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, page: string, shown?: string) => shown ?? page)
      .replace(/'{2,}/g, ''),
  );
}

// "(AFP via RFI)" -> "AFP via RFI"; "(''Teletrece'' <small>in Spanish</small>)" -> "Teletrece in Spanish".
const outletName = (raw: string | undefined, url: string) =>
  cleanWikitext(raw ?? '')
    .replace(/^\(|\)$/g, '')
    .trim() || new URL(url).hostname.replace(/^www\./, '');

// The sources of a bullet and the bullet's text without them.
function takeSources(raw: string): { text: string; sources: WikiSource[] } {
  const sources: WikiSource[] = [];
  const rest = raw.replace(SOURCE_LINK, (_m, url: string, name?: string) => {
    sources.push({ url, name: outletName(name, url) });
    return ' ';
  });
  return { text: cleanWikitext(rest), sources };
}

// Events of one day page. The page is headings (`'''Armed conflicts and attacks'''`) and nested bullets (`*`, `**`, ...).
// A bullet with bullets under it is a topic ("Yemeni civil war"); a bullet with none is an event. A top-level bullet
// with none is an event too.
export function parseDay(wikitext: string, day: string): WikiEvent[] {
  const bullets: { depth: number; raw: string; section: string }[] = [];
  let section = '';
  for (const line of wikitext.split('\n')) {
    const heading = line.match(/^'''(.+?)'''\s*$/);
    if (heading) {
      section = cleanWikitext(heading[1]!);
      continue;
    }
    const bullet = line.match(/^(\*+)\s*(.*)$/);
    if (bullet) bullets.push({ depth: bullet[1]!.length, raw: bullet[2]!, section });
  }

  const events: WikiEvent[] = [];
  const topics: string[] = []; // topics[d] is the nearest bullet of depth d + 1 above
  for (const [i, b] of bullets.entries()) {
    const isTopic = (bullets[i + 1]?.depth ?? 0) > b.depth;
    if (isTopic) {
      topics.length = b.depth - 1;
      topics[b.depth - 1] = takeSources(b.raw).text;
      continue;
    }
    topics.length = Math.min(topics.length, b.depth - 1);
    const { text, sources } = takeSources(b.raw);
    if (text)
      events.push({ day, section: b.section, topics: topics.slice(0, b.depth - 1).filter(Boolean), text, sources });
  }
  return events;
}

// The first sentence, cut at MAX_TITLE. A sentence ends at . ! or ? followed by a capital letter.
function headline(text: string): string {
  const first = text.split(/(?<=[.!?])\s+(?=[A-Z"'“])/)[0] ?? text;
  return first.length > MAX_TITLE ? `${first.slice(0, MAX_TITLE - 1).trimEnd()}…` : first;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Published at the start of the day of the page: the page says which day, not when. Never in the future.
function dayStart(day: string, fetchedAt: Date): Date {
  const start = new Date(`${day}T00:00:00Z`);
  return start > fetchedAt ? fetchedAt : start;
}

const dayPageUrl = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${WIKINEWS_CONFIG.pageUrl}/${y}_${MONTHS[m - 1]}_${d}`;
};

export function toArticle(event: WikiEvent, fetchedAt: Date): NewsArticleInsert {
  const first = event.sources[0];
  const url = first ? canonicalUrl(first.url) : dayPageUrl(event.day);
  const where = [event.section, ...event.topics].filter(Boolean).join(' › ');
  const body = [
    `Wikipedia current events, ${event.day}${where ? ` · ${where}` : ''}`,
    event.text,
    event.sources.length ? `Sources: ${event.sources.map((s) => s.name).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    origin: 'wikinews',
    // The day and the first source, not the text: editors rewrite the text, and an edited event must stay one row.
    externalId: sha256(`${event.day}|${first ? url : event.text}`),
    url,
    title: headline(event.text),
    body,
    author: null,
    lang: 'en',
    feedTags: ['wikipedia', 'current-events', ...(event.section ? [slug(event.section)] : [])],
    publishedAt: dayStart(event.day, fetchedAt),
    collectedAt: fetchedAt,
    // The event, in an editor's words, is all the text this row has. The page it cites is not fetched for it: that article
    // is stored on its own when one of our feeds has it. The text service would otherwise replace the summary with the article.
    textStatus: 'kept',
    textReadyAt: fetchedAt,
  };
}
