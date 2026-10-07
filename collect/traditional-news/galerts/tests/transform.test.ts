import type Parser from 'rss-parser';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../../../_shared/util';
import type { Feed } from '../../_shared/feed';
import { toArticle } from '../transform';

const fetchedAt = new Date('2026-10-04T12:00:00Z');
const feed: Feed = { name: 'Google Alerts: War', url: 'x', origin: 'galerts', tags: ['galerts', 'war'] };
const item = (over: Partial<Parser.Item> & Record<string, unknown> = {}) =>
  ({ title: 'Title', link: 'https://www.google.com/url?rct=j&url=https://www.reuters.com/world/x/&ct=ga', guid: 'tag:google.com,2013:googlealerts/feed:123', isoDate: '2026-10-04T10:00:00Z', ...over }) as Parser.Item;

describe('toArticle (Google Alerts)', () => {
  it('unwraps the redirect and keys the article by its URL, not the guid', () => {
    const a = toArticle(feed, item(), fetchedAt)!;
    expect(a.url).toBe('https://www.reuters.com/world/x/');
    expect(a.externalId).toBe(sha256('https://www.reuters.com/world/x/'));
    expect(a).toMatchObject({ origin: 'galerts', feedTags: ['galerts', 'war'] });
  });

  it('gives the same id to the same article from two different alerts', () => {
    const other = { ...feed, name: 'Google Alerts: nuclear', tags: ['galerts', 'nuclear'] };
    const a = toArticle(feed, item(), fetchedAt)!;
    const b = toArticle(other, item({ guid: 'tag:google.com,2013:googlealerts/feed:999' }), fetchedAt)!;
    expect(b.externalId).toBe(a.externalId);
  });

  it('keeps the link as it is when it is not a redirect', () => {
    const a = toArticle(feed, item({ link: 'https://example.com/a?utm_source=x' }), fetchedAt)!;
    expect(a.url).toBe('https://example.com/a');
  });

  it('skips items without a link or a title', () => {
    expect(toArticle(feed, item({ link: undefined }), fetchedAt)).toBeNull();
    expect(toArticle(feed, item({ title: '' }), fetchedAt)).toBeNull();
  });
});
