import type Parser from 'rss-parser';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../../lib/util';
import type { Feed } from './config';
import { toArticle } from './transform';

const fetchedAt = new Date('2026-10-04T12:00:00Z');
const feed: Feed = { name: 'RT', url: 'https://www.rt.com/rss/', origin: 'rss:rt', tags: ['news', 'russia'], lang: 'ru' };
const galerts: Feed = { name: 'Google Alerts: War', url: 'x', origin: 'galerts', tags: ['galerts', 'war'] };
const item = (over: Partial<Parser.Item> & Record<string, unknown> = {}) =>
  ({ title: 'Title', link: 'https://www.rt.com/news/1/?utm_source=rss', guid: 'guid-1', isoDate: '2026-10-04T10:00:00Z', ...over }) as Parser.Item;

describe('toArticle', () => {
  it('maps a normal feed item: guid as id, clean URL, feed tags and language', () => {
    const a = toArticle(feed, item({ contentSnippet: 'Body <b>text</b>', creator: 'RT' }), fetchedAt)!;
    expect(a).toMatchObject({
      origin: 'rss:rt',
      externalId: 'guid-1',
      url: 'https://www.rt.com/news/1/',
      title: 'Title',
      body: 'Body text',
      author: 'RT',
      lang: 'ru',
      feedTags: ['news', 'russia'],
    });
    expect(a.publishedAt).toEqual(new Date('2026-10-04T10:00:00Z'));
  });

  it('Google Alerts: unwraps the redirect and keys by the article URL, not the guid', () => {
    const link = 'https://www.google.com/url?rct=j&url=https://www.reuters.com/world/x/&ct=ga';
    const a = toArticle(galerts, item({ link, guid: 'tag:google.com,2013:googlealerts/feed:123' }), fetchedAt)!;
    expect(a.url).toBe('https://www.reuters.com/world/x/');
    expect(a.externalId).toBe(sha256('https://www.reuters.com/world/x/'));
  });

  it('falls back to a URL hash when the guid is an empty XML object', () => {
    const a = toArticle(feed, item({ guid: { $: { isPermaLink: 'false' } } as never }), fetchedAt)!;
    expect(a.externalId).toBe(sha256('https://www.rt.com/news/1/'));
  });

  it('reads an Atom author object as its name', () => {
    const a = toArticle(feed, item({ creator: { name: ['Aaron Luber'], title: [''] } as never }), fetchedAt)!;
    expect(a.author).toBe('Aaron Luber');
  });

  it('uses the fetch time when the date is missing or in the future', () => {
    expect(toArticle(feed, item({ isoDate: undefined, pubDate: undefined }), fetchedAt)!.publishedAt).toEqual(fetchedAt);
    expect(toArticle(feed, item({ isoDate: '2026-10-04T20:00:00Z' }), fetchedAt)!.publishedAt).toEqual(fetchedAt);
  });

  it('skips items without a link or a title', () => {
    expect(toArticle(feed, item({ link: undefined }), fetchedAt)).toBeNull();
    expect(toArticle(feed, item({ title: '' }), fetchedAt)).toBeNull();
  });
});
