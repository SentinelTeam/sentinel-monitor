import type Parser from 'rss-parser';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../../../_shared/util';
import type { Feed } from '../feed';
import { toArticle } from '../transform';

const fetchedAt = new Date('2026-10-04T12:00:00Z');
const feed: Feed = {
  name: 'RT',
  url: 'https://www.rt.com/rss/',
  origin: 'rss:rt',
  tags: ['news', 'russia'],
  lang: 'ru',
};
const item = (over: Partial<Parser.Item> & Record<string, unknown> = {}) =>
  ({
    title: 'Title',
    link: 'https://www.rt.com/news/1/?utm_source=rss',
    guid: 'guid-1',
    isoDate: '2026-10-04T10:00:00Z',
    ...over,
  }) as Parser.Item;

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

  it('falls back to a URL hash when the guid is an empty XML object', () => {
    const a = toArticle(feed, item({ guid: { $: { isPermaLink: 'false' } } as never }), fetchedAt)!;
    expect(a.externalId).toBe(sha256('https://www.rt.com/news/1/'));
  });

  it('reads an Atom author object as its name', () => {
    const a = toArticle(feed, item({ creator: { name: ['Aaron Luber'], title: [''] } as never }), fetchedAt)!;
    expect(a.author).toBe('Aaron Luber');
  });

  it('uses the fetch time when the date is missing or in the future', () => {
    expect(toArticle(feed, item({ isoDate: undefined, pubDate: undefined }), fetchedAt)!.publishedAt).toEqual(
      fetchedAt,
    );
    expect(toArticle(feed, item({ isoDate: '2026-10-04T20:00:00Z' }), fetchedAt)!.publishedAt).toEqual(fetchedAt);
  });

  it('skips items without a link or a title', () => {
    expect(toArticle(feed, item({ link: undefined }), fetchedAt)).toBeNull();
    expect(toArticle(feed, item({ title: '' }), fetchedAt)).toBeNull();
  });
});

describe('toArticle (Google Alerts feeds)', () => {
  const alert: Feed = {
    name: 'Google Alerts: War',
    url: 'x',
    origin: 'galerts',
    tags: ['galerts', 'war'],
    identity: 'google-alerts',
  };
  const alertItem = (over: Partial<Parser.Item> & Record<string, unknown> = {}) =>
    item({
      link: 'https://www.google.com/url?rct=j&url=https://www.reuters.com/world/x/&ct=ga',
      guid: 'tag:google.com,2013:googlealerts/feed:123',
      ...over,
    });

  it('unwraps the redirect and keys the article by its URL, not the guid', () => {
    const a = toArticle(alert, alertItem(), fetchedAt)!;
    expect(a.url).toBe('https://www.reuters.com/world/x/');
    expect(a.externalId).toBe(sha256('https://www.reuters.com/world/x/'));
    expect(a).toMatchObject({ origin: 'galerts', feedTags: ['galerts', 'war'] });
  });

  it('gives the same id to the same article from two different alerts', () => {
    const other = { ...alert, name: 'Google Alerts: nuclear', tags: ['galerts', 'nuclear'] };
    const a = toArticle(alert, alertItem(), fetchedAt)!;
    const b = toArticle(other, alertItem({ guid: 'tag:google.com,2013:googlealerts/feed:999' }), fetchedAt)!;
    expect(b.externalId).toBe(a.externalId);
  });

  it('keeps the link as it is when it is not a redirect', () => {
    expect(toArticle(alert, alertItem({ link: 'https://example.com/a?utm_source=x' }), fetchedAt)!.url).toBe(
      'https://example.com/a',
    );
  });

  it('a normal feed is not unwrapped, even with a url parameter in its link', () => {
    const a = toArticle(feed, item({ link: 'https://example.com/go?url=https://other.com/x' }), fetchedAt)!;
    expect(a.url).toBe('https://example.com/go?url=https://other.com/x');
  });

  describe('a feed that writes its dates as a bare local time (ECNS, in Beijing time)', () => {
    const ecns: Feed = {
      name: 'ECNS',
      url: 'https://www.ecns.cn/rss/rss.xml',
      origin: 'rss:ecns',
      tags: ['news'],
      utcOffset: '+08:00',
    };
    // rss-parser reads '2026-10-14 22:06:06' in the time zone of the machine: its isoDate is wrong, and is not used for these feeds.
    const bare = (pubDate: string) =>
      item({ pubDate, isoDate: new Date(pubDate.replace(' ', 'T') + 'Z').toISOString(), guid: undefined });
    const at = new Date('2026-10-14T22:30:00Z');

    it('reads the date in the feed’s zone: 22:06 in Beijing is 14:06 UTC', () => {
      expect(toArticle(ecns, bare('2026-10-14 22:06:06'), at)!.publishedAt).toEqual(new Date('2026-10-14T14:06:06Z'));
    });

    it('does not make a recent item look like it is in the future: 22:06 Beijing is 8 hours before 22:30 UTC, not 36 minutes before', () => {
      const a = toArticle(ecns, bare('2026-10-14 22:06:06'), at)!;
      expect(a.publishedAt.getTime()).toBeLessThan(at.getTime() - 7 * 3_600_000);
      expect(a.publishedAt).not.toEqual(at);
    });

    it('still uses the fetch time for a date that is in the future even in its own zone', () => {
      expect(toArticle(ecns, bare('2026-10-15 09:00:00'), at)!.publishedAt).toEqual(at);
    });

    it('leaves a date that has a zone alone, even in such a feed', () => {
      const a = toArticle(
        ecns,
        item({ pubDate: 'Wed, 14 Oct 2026 10:00:00 GMT', isoDate: '2026-10-14T10:00:00.000Z' }),
        at,
      )!;
      expect(a.publishedAt).toEqual(new Date('2026-10-14T10:00:00Z'));
    });

    it('does nothing for a feed without the setting: its bare dates are read as before', () => {
      expect(toArticle({ ...ecns, utcOffset: undefined }, bare('2026-10-14 10:00:00'), at)!.publishedAt).toEqual(
        new Date('2026-10-14T10:00:00Z'),
      );
    });
  });
});
