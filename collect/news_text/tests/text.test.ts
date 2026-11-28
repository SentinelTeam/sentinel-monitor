import { describe, expect, it } from 'vitest';
import { decide, failureReason, olderPageDate, TEXT_ERROR_MAX } from '../decide';
import { extractPage, extractText } from '../extract';
import { isPublicHttpUrl } from '../fetch';

const para =
  'The ministry said on Tuesday that the convoy had crossed the border at dawn and that talks would resume. ';
const page = (inner: string) =>
  `<html><head><title>t</title></head><body><nav>Home | World | Sport</nav>${inner}<footer>Subscribe to our newsletter</footer></body></html>`;

describe('extractText', () => {
  it('returns the article and leaves out the page furniture', () => {
    const html = page(`<article><h1>Convoy crosses border</h1>${`<p>${para}</p>`.repeat(6)}</article>`);
    const text = extractText(html, 'https://example.com/a', 20_000)!;
    expect(text).toContain('convoy had crossed the border');
    expect(text).not.toContain('Subscribe to our newsletter');
    expect(text).not.toContain('Home | World');
  });

  it('returns almost nothing for a page with no article (decide() then marks it failed)', () => {
    expect(extractText('<html><body><p>Hi</p></body></html>', 'https://example.com', 20_000) ?? '').toHaveLength(2);
  });

  it('cuts long text', () => {
    const html = page(`<article>${`<p>${para}</p>`.repeat(50)}</article>`);
    const text = extractText(html, 'https://example.com/a', 500)!;
    expect(text.length).toBeLessThanOrEqual(501);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('extractPage', () => {
  const body = `<article><h1>Convoy crosses border</h1>${`<p>${para}</p>`.repeat(6)}</article>`;

  it('gives the date the page states, from a meta tag or JSON-LD', () => {
    const meta = `<html><head><meta property="article:published_time" content="2026-02-28T09:00:00Z"></head><body>${body}</body></html>`;
    expect(extractPage(meta, 'https://example.com/a', 20_000)?.publishedTime).toBe('2026-02-28T09:00:00Z');
    const ld = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"NewsArticle","datePublished":"2026-02-28T09:00:00Z"}</script></head><body>${body}</body></html>`;
    expect(extractPage(ld, 'https://example.com/a', 20_000)?.publishedTime).toBe('2026-02-28T09:00:00Z');
  });
  it('gives null when the page states none', () => {
    expect(extractPage(page(body), 'https://example.com/a', 20_000)?.publishedTime).toBeNull();
  });
});

describe('olderPageDate', () => {
  const now = new Date('2026-10-21T12:00:00Z');
  const gdelt = {
    id: 1,
    origin: 'gdelt',
    url: 'https://example.com/a',
    body: null,
    publishedAt: new Date('2026-10-10T11:30:00Z'),
  };

  it('takes a page date that is much older, for GDELT', () => {
    expect(olderPageDate(gdelt, '2026-02-28T09:00:00Z', now)).toEqual(new Date('2026-02-28T09:00:00Z'));
    expect(olderPageDate(gdelt, '2026-02-28', now)).toEqual(new Date('2026-02-28T00:00:00Z'));
  });
  it('leaves other origins alone', () => {
    expect(olderPageDate({ ...gdelt, origin: 'rss:x' }, '2026-02-28', now)).toBeNull();
  });
  it('ignores a date that is not older by a day (a time zone, not an old story), or newer', () => {
    expect(olderPageDate(gdelt, '2026-10-10T02:00:00Z', now)).toBeNull();
    expect(olderPageDate(gdelt, '2026-10-12T00:00:00Z', now)).toBeNull();
  });
  it('ignores a future date, an unparseable one and a broken tag', () => {
    expect(olderPageDate({ ...gdelt, publishedAt: new Date('2026-12-01T00:00:00Z') }, '2026-11-30', now)).toBeNull();
    expect(olderPageDate(gdelt, 'yesterday-ish', now)).toBeNull();
    expect(olderPageDate(gdelt, '1970-01-01T00:00:00Z', now)).toBeNull();
    expect(olderPageDate(gdelt, '0001-01-01T00:00:00Z', now)).toBeNull();
    expect(olderPageDate(gdelt, null, now)).toBeNull();
  });
});

describe('decide', () => {
  const row = {
    id: 1,
    origin: 'rss:x',
    url: 'https://example.com/a',
    body: 'short snippet',
    publishedAt: new Date('2026-10-10T11:30:00Z'),
  };
  const long = 'x'.repeat(500);

  it('keeps a body that is already long', () => {
    expect(decide({ ...row, body: 'y'.repeat(2000) }, long)).toEqual({ status: 'kept' });
  });
  it('replaces a snippet with the page text', () => {
    expect(decide(row, long)).toEqual({ status: 'fetched', body: long });
  });
  it('fails when there is no text, or too little', () => {
    expect(decide(row, null)).toEqual({ status: 'failed' });
    expect(decide(row, 'cookie wall')).toEqual({ status: 'failed' });
  });
  it('keeps the GDELT counts line above the text', () => {
    const gdelt = { ...row, origin: 'gdelt', body: 'GDELT GKG counts: 120 killed, 3 wounded' };
    expect(decide(gdelt, long)).toEqual({ status: 'fetched', body: `${gdelt.body}\n\n${long}` });
  });

  it('carries an older page date for GDELT, also when the text is too short to use', () => {
    const gdelt = { ...row, origin: 'gdelt' };
    expect(decide(gdelt, long, '2026-02-28T09:00:00Z')).toMatchObject({
      status: 'fetched',
      publishedAt: new Date('2026-02-28T09:00:00Z'),
    });
    expect(decide(gdelt, null, '2026-02-28T09:00:00Z')).toEqual({
      status: 'failed',
      publishedAt: new Date('2026-02-28T09:00:00Z'),
    });
  });
  it('does not set a date for other origins, or for a kept row', () => {
    expect(decide(row, long, '2026-02-28T09:00:00Z')).not.toHaveProperty('publishedAt');
    const gdeltKept = { ...row, origin: 'gdelt', body: 'y'.repeat(2000) };
    expect(decide(gdeltKept, long, '2026-02-28T09:00:00Z')).toEqual({ status: 'kept' });
  });
});

describe('failureReason', () => {
  it('is what the fetch said, on one line', () => {
    expect(failureReason('HTTP 403; lynx: text too short')).toBe('HTTP 403; lynx: text too short');
    expect(failureReason('no article found\n  in the page')).toBe('no article found in the page');
  });

  it('says the text was too short when the fetch gave a text and no reason', () => {
    expect(failureReason('')).toBe('text too short');
  });

  it('cuts a long reason', () => {
    const cut = failureReason('x'.repeat(1000));
    expect(cut).toHaveLength(TEXT_ERROR_MAX);
    expect(cut.endsWith('…')).toBe(true);
  });
});

describe('isPublicHttpUrl', () => {
  it('accepts normal pages', () => {
    expect(isPublicHttpUrl('https://www.reuters.com/world/x')).toBe(true);
    expect(isPublicHttpUrl('http://example.org/a?b=1')).toBe(true);
  });
  it('refuses the local machine and private networks', () => {
    for (const u of [
      'http://localhost:3000',
      'http://127.0.0.1/x',
      'http://10.1.2.3/',
      'http://192.168.0.5/',
      'http://172.20.0.1/',
      'http://169.254.169.254/latest',
      'http://[::1]/',
      'http://db.internal/',
      'file:///etc/passwd',
      'ftp://example.com/',
      'not a url',
    ]) {
      expect(isPublicHttpUrl(u), u).toBe(false);
    }
  });
});
