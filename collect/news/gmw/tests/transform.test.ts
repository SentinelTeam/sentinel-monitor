import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFrontPage, recent, toArticle } from '../transform';

// The front page of mil.gmw.cn as downloaded on 2026-10-14 at 03:25 UTC, unchanged.
const html = readFileSync(new URL('./front.html', import.meta.url), 'utf8');
const links = parseFrontPage(html);
const now = new Date('2026-10-14T03:30:00Z'); // 11:30 on 14 Oct in Beijing

describe('parseFrontPage', () => {
  it('finds each article once, with its id, its address and its day', () => {
    expect(links).toHaveLength(38); // 40 links in the page, 2 of them to news.gmw.cn
    expect(new Set(links.map((l) => l.id)).size).toBe(38);
    expect(links[0]).toMatchObject({
      id: '39045152',
      url: 'https://mil.gmw.cn/2026-10/14/content_39045152.htm',
      title: '“长城-2026”反恐国际论坛在北京开幕',
      day: '2026-10-14',
    });
  });

  it('keeps only articles of the military section: the news.gmw.cn links are left out', () => {
    expect(links.every((l) => l.url.startsWith('https://mil.gmw.cn/'))).toBe(true);
  });

  it('takes the text of the link as the title, and the first one that has text when a picture links there too', () => {
    expect(links.filter((l) => l.title).length).toBe(38);
    expect(links.every((l) => !/\s{2}|\n/.test(l.title))).toBe(true);
  });

  it('is empty for a page with no article links', () => {
    expect(parseFrontPage('<html><body><a href="/node_1.htm">x</a></body></html>')).toEqual([]);
  });
});

describe('recent', () => {
  it('keeps the articles of the last 3 Beijing days and leaves the older ones the page also links', () => {
    const days = new Set(recent(links, now).map((l) => l.day));
    expect([...days].every((d) => d >= '2026-10-12')).toBe(true);
    expect(days.has('2026-10-14') && days.has('2026-10-13') && days.has('2026-10-12')).toBe(true);
    expect(links.some((l) => l.day < '2026-10-01')).toBe(true); // the page does link September articles
    expect(recent(links, now).some((l) => l.day < '2026-10-12')).toBe(false);
  });

  it('counts days in Beijing, not in UTC: at 17:00 UTC on 14 Oct it is already the 15th there', () => {
    const late = new Date('2026-10-14T17:00:00Z');
    expect(recent(links, late).some((l) => l.day === '2026-10-12')).toBe(false);
    expect(recent(links, late).some((l) => l.day === '2026-10-13')).toBe(true);
  });

  it('drops an article dated in the future and one with no title', () => {
    const future = { id: '1', url: 'https://mil.gmw.cn/2026-10/20/content_1.htm', title: 'x', day: '2026-10-20' };
    const blank = { id: '2', url: 'https://mil.gmw.cn/2026-10/14/content_2.htm', title: '', day: '2026-10-14' };
    expect(recent([future, blank], now)).toEqual([]);
  });
});

describe('toArticle', () => {
  it('builds a row with no body: the text service fills it in', () => {
    const row = toArticle(links[0]!, now);
    expect(row).toMatchObject({
      origin: 'gmw',
      externalId: '39045152',
      url: 'https://mil.gmw.cn/2026-10/14/content_39045152.htm',
      title: '“长城-2026”反恐国际论坛在北京开幕',
      body: null,
      lang: 'zh',
      feedTags: ['gmw', 'china', 'military', 'state-media'],
    });
    expect(row.textStatus).toBeUndefined(); // left to its default, 'pending'
  });

  it('dates the article at the start of its day in Beijing, which is 16:00 UTC the day before', () => {
    expect(toArticle(links[0]!, now).publishedAt.toISOString()).toBe('2026-10-13T16:00:00.000Z');
  });
});
