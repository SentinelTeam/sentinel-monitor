import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { searchUrl } from '../fetch';
import { discussionUrl, toArticle } from '../transform';
import type { HnSearchResponse } from '../types';

// Six real hits from Algolia's search_by_date on 2026-10-13 (children and highlight data removed): link stories,
// an Ask/Launch HN post with no url, and a link story that also has story_text.
const sample = JSON.parse(readFileSync(new URL('./sample.search.json', import.meta.url), 'utf8')) as HnSearchResponse;
const fetchedAt = new Date('2026-10-13T22:00:00Z');
const hit = (id: string) => sample.hits.find((h) => h.objectID === id)!;

describe('toArticle', () => {
  it('turns a link story into a row with the HN id, the link and no body', () => {
    const row = toArticle(hit('50078653'), fetchedAt)!;
    expect(row).toMatchObject({
      origin: 'hn',
      externalId: '50078653',
      url: 'https://www.reuters.com/world/us/fbi-arrests-former-openai-employee-planting-listening-device-2026-10-13/',
      body: null,
      author: 'jawiggins',
      feedTags: ['hackernews', 'tech'],
    });
    expect(row.publishedAt.toISOString()).toBe('2026-10-13T20:59:13.000Z');
  });

  it('uses the HN page as the url of a post with no link, and its text (as plain text) as the body', () => {
    const row = toArticle(hit('50073471'), fetchedAt)!;
    expect(row.url).toBe(discussionUrl('50073471'));
    expect(row.body).toMatch(/^Hey Hacker News! I'm Eric/);
    expect(row.body).not.toMatch(/&#x27;|<p>/);
  });

  it('keeps the link when a story has both a link and text', () => {
    const row = toArticle(hit('50078141'), fetchedAt)!;
    expect(row.url).toMatch(/^https?:\/\/(?!news\.ycombinator)/);
    expect(row.body).not.toBeNull();
  });

  it('returns a row for every sample hit, each with a distinct external id', () => {
    const rows = sample.hits.map((h) => toArticle(h, fetchedAt));
    expect(rows.every((r) => r !== null)).toBe(true);
    expect(new Set(rows.map((r) => r!.externalId)).size).toBe(sample.hits.length);
  });

  it('drops a hit with no title or no id', () => {
    expect(toArticle({ ...hit('50078653'), title: ' ' }, fetchedAt)).toBeNull();
    expect(toArticle({ ...hit('50078653'), objectID: '' }, fetchedAt)).toBeNull();
  });

  it('uses the fetch time for a date in the future', () => {
    const row = toArticle({ ...hit('50078653'), created_at_i: fetchedAt.getTime() / 1000 + 3600 }, fetchedAt)!;
    expect(row.publishedAt).toEqual(fetchedAt);
  });
});

describe('searchUrl', () => {
  it('asks for stories over the point cut from the last 48 hours, with the operators encoded', () => {
    const url = new URL(searchUrl(fetchedAt, 2));
    const since = fetchedAt.getTime() / 1000 - 48 * 3600;
    expect(url.searchParams.get('tags')).toBe('story');
    expect(url.searchParams.get('numericFilters')).toBe(`points>=10,created_at_i>${since}`);
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.search).not.toMatch(/[<>]/); // a raw > makes Algolia answer 400
  });
});
