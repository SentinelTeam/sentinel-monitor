import { describe, expect, it } from 'vitest';
import { alike, parseView, viewHref } from './params';

describe('parseView', () => {
  it('takes what the address says, and the defaults for the rest', () => {
    expect(parseView({})).toEqual({ days: 7, kind: '', source: '' });
    expect(parseView({ days: '30', kind: 'tweet', source: ' r/europe ' })).toEqual({
      days: 30,
      kind: 'tweet',
      source: 'r/europe',
    });
  });

  it('ignores a period or a kind that is not one of ours, and keeps only the first of a repeated one', () => {
    expect(parseView({ days: '5', kind: 'nothing' })).toEqual({ days: 7, kind: '', source: '' });
    expect(parseView({ days: ['3', '30'], kind: ['news_article', 'tweet'] })).toMatchObject({
      days: 3,
      kind: 'news_article',
    });
  });

  it('cuts a source to 100 characters, as the API accepts', () => {
    expect(parseView({ source: 'x'.repeat(300) }).source).toHaveLength(100);
  });
});

describe('viewHref', () => {
  it('leaves out what is the default', () => {
    expect(viewHref({ days: 7, kind: '', source: '' })).toBe('/possibly-new');
    expect(viewHref({ days: 30, kind: '', source: '' })).toBe('/possibly-new?days=30');
    expect(viewHref({ days: 7, kind: 'tweet', source: 'a b' })).toBe('/possibly-new?kind=tweet&source=a+b');
  });

  it('is read back as the same view', () => {
    const v = { days: 3, kind: 'news_article', source: 'bbc & co' };
    const q = Object.fromEntries(new URL(`http://x${viewHref(v)}`).searchParams);
    expect(parseView(q)).toEqual(v);
  });
});

describe('alike', () => {
  it('says the similarity as a percentage, kept between 0 and 100', () => {
    expect(alike(0.414)).toBe('41% alike');
    expect(alike(1)).toBe('100% alike');
    expect(alike(-0.3)).toBe('0% alike');
  });
});
