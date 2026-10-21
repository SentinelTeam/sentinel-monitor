import { describe, expect, it } from 'vitest';
import { decide } from '../decide';
import { extractText } from '../extract';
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

describe('decide', () => {
  const row = { id: 1, origin: 'rss:x', url: 'https://example.com/a', body: 'short snippet' };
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
