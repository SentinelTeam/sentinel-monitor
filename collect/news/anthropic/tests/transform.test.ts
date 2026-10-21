import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { candidates, externalId, isRecent, parsePage, parseSitemap, toArticle } from '../transform';

// The sitemap of anthropic.com as downloaded on 2026-10-14, unchanged, and the <head> of two posts (the rest of each page is
// left out; the parser reads only the head).
const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const entries = parseSitemap(read('sitemap.xml'));
const now = new Date('2026-10-14T03:30:00Z');

describe('parseSitemap', () => {
  it('lists the posts of the news, research and engineering sections, and only those', () => {
    const bySection = (s: string) => entries.filter((e) => e.section === s).length;
    expect([bySection('news'), bySection('research'), bySection('engineering')]).toEqual([266, 168, 26]);
    expect(entries).toHaveLength(460);
    expect(entries.every((e) => ['news', 'research', 'engineering'].includes(e.section))).toBe(true);
  });

  it('leaves out a section’s own index page and the other sections', () => {
    expect(entries.map((e) => e.url)).not.toContain('https://www.anthropic.com/news');
    expect(entries.some((e) => e.url.includes('/legal/') || e.url.includes('/events/'))).toBe(false);
  });

  it('reads the address, the slug and the modified time', () => {
    const e = entries.find((x) => x.slug === 'claude-discovers-novel-enzyme-system')!;
    expect(e).toMatchObject({
      url: 'https://www.anthropic.com/news/claude-discovers-novel-enzyme-system',
      section: 'news',
    });
    expect(e.modified.toISOString()).toBe('2026-10-13T00:18:23.000Z');
    expect(externalId(e)).toBe('news/claude-discovers-novel-enzyme-system');
  });

  it('is empty for something that is not a sitemap', () => {
    expect(parseSitemap('<html>blocked</html>')).toEqual([]);
  });
});

describe('candidates', () => {
  it('keeps the posts modified within 14 days: 9 news, 9 research, 1 engineering on 14 Oct', () => {
    const c = candidates(entries, now);
    expect(c).toHaveLength(19);
    expect(c.filter((e) => e.section === 'news')).toHaveLength(9);
  });

  it('leaves out a post modified in the future', () => {
    const future = {
      url: 'https://www.anthropic.com/news/x',
      section: 'news',
      slug: 'x',
      modified: new Date('2026-10-20T00:00:00Z'),
    };
    expect(candidates([future], now)).toEqual([]);
  });
});

describe('parsePage', () => {
  it('reads the title, the description and both dates', () => {
    expect(parsePage(read('news-enzyme.html'))).toEqual({
      title: 'Claude discovers a novel enzyme system',
      description:
        'In early results from our new life sciences research lab, Claude agents found an enzyme system whose function is still unknown.',
      published: new Date('2026-09-23T16:06:00.000Z'),
      modified: new Date('2026-10-13T00:18:23.000Z'),
    });
  });

  it('drops the company’s boilerplate description', () => {
    const page = parsePage(read('news-cyber-mission.html'))!;
    expect(page.title).toBe('Introducing the Anthropic Cyber Mission');
    expect(page.description).toBeNull();
  });

  it('is null for a page with no publish date, or none at all', () => {
    expect(parsePage('<html><head><title>Careers \\ Anthropic</title></head></html>')).toBeNull();
    expect(parsePage('')).toBeNull();
  });
});

describe('isRecent', () => {
  it('is about when the post was published, not when it was edited', () => {
    expect(isRecent(parsePage(read('news-enzyme.html'))!, now)).toBe(false); // published 23 Sept, edited 13 Oct
    expect(isRecent(parsePage(read('news-cyber-mission.html'))!, now)).toBe(true); // published 8 Oct
  });
});

describe('toArticle', () => {
  const entry = entries.find((e) => e.slug === 'anthropic-cyber-mission')!;
  const page = parsePage(read('news-cyber-mission.html'))!;

  it('builds a row with the sitemap path as its id and the publish date, not the edit date', () => {
    const row = toArticle(entry, page, now);
    expect(row).toMatchObject({
      origin: 'anthropic',
      externalId: 'news/anthropic-cyber-mission',
      url: 'https://www.anthropic.com/news/anthropic-cyber-mission',
      title: 'Introducing the Anthropic Cyber Mission',
      body: null,
      lang: 'en',
      feedTags: ['anthropic', 'ai', 'lab', 'news'],
    });
    expect(row.publishedAt.toISOString()).toBe('2026-10-08T09:04:16.632Z');
    expect(row.textStatus).toBeUndefined(); // left to its default, 'pending': the text service fetches the post
  });

  it('keeps a real description as the body for now', () => {
    const enzyme = entries.find((e) => e.slug === 'claude-discovers-novel-enzyme-system')!;
    expect(toArticle(enzyme, parsePage(read('news-enzyme.html'))!, now).body).toMatch(/^In early results/);
  });
});
