import { describe, expect, it } from 'vitest';
import { canonicalUrl, chunk, decodeEntities, mapLimited, plainText, sha256 } from '../util';

describe('canonicalUrl', () => {
  it('strips tracking parameters and the #fragment, keeps the rest', () => {
    expect(canonicalUrl('https://example.com/a?id=7&utm_source=x&utm_medium=y&fbclid=z#top')).toBe(
      'https://example.com/a?id=7',
    );
  });
  it('leaves a clean URL unchanged', () => {
    expect(canonicalUrl('https://www.reuters.com/world/asia/story-2026-10-04/')).toBe(
      'https://www.reuters.com/world/asia/story-2026-10-04/',
    );
  });
  it('returns something that is not a URL as is (trimmed)', () => {
    expect(canonicalUrl('  not a url ')).toBe('not a url');
  });
});

describe('decodeEntities', () => {
  it('decodes named and numeric entities and leaves an unknown one alone', () => {
    expect(decodeEntities('&gt;&gt;1 &amp; I&#039;m &quot;in&quot; &#x41; &unknown;')).toBe(
      '>>1 & I\'m "in" A &unknown;',
    );
  });
});

describe('plainText', () => {
  it('removes tags and collapses whitespace', () => {
    expect(plainText('<p>Hello <b>world</b></p>\n\n<br/>again')).toBe('Hello world again');
  });
  it('decodes named, decimal and hex entities', () => {
    expect(plainText('Tom &amp; Jerry &quot;say&quot; &#39;hi&#39; &#x2014; ok')).toBe(`Tom & Jerry "say" 'hi' — ok`);
  });
  it('leaves unknown entities alone', () => {
    expect(plainText('a &unknown; b')).toBe('a &unknown; b');
  });
});

describe('chunk', () => {
  it('splits into pieces of at most n', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});

describe('mapLimited', () => {
  it('keeps input order and never exceeds the limit', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const out = await mapLimited([5, 1, 4, 2, 3], 2, async (n) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, n * 2));
      inFlight--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(maxInFlight).toBe(2);
  });
});

describe('sha256', () => {
  it('is the hex digest', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
