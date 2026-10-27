import { describe, expect, it } from 'vitest';
import type { BrowseItem } from '../../api/contract';
import { addPage, excerpt, filtersHref, parseFilters } from './browse';

const item = (key: string): BrowseItem => ({
  key,
  kind: 'tweet',
  source: '@a',
  title: null,
  body: key,
  author: null,
  context: null,
  url: null,
  publishedAt: '2026-10-16T08:00:00.000Z',
  lang: null,
});

describe('excerpt', () => {
  it('keeps a short text whole, with its whitespace made plain', () => {
    expect(excerpt('  Oil   rose\n today ')).toBe('Oil rose today');
    expect(excerpt(null)).toBe('');
  });

  it('cuts a long text at a word and says so', () => {
    const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
    const cut = excerpt(long, 100);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(101);
    expect(
      cut
        .slice(0, -1)
        .split(' ')
        .every((w) => /^word\d+$/.test(w)),
    ).toBe(true);
  });
});

describe('addPage', () => {
  it('adds the items of an older page and leaves out the ones already shown', () => {
    expect(addPage([item('t1'), item('t2')], [item('t2'), item('t3')]).map((i) => i.key)).toEqual(['t1', 't2', 't3']);
  });
});

describe('the address of Browse', () => {
  it('is the path alone for the default filters, and the defaults are read from nothing', () => {
    const none = parseFilters({});
    expect(none).toEqual({ kind: '', source: '', q: '', list: '', hours: 24 });
    expect(filtersHref(none)).toBe('/browse');
  });

  it('keeps what was chosen and gives it back the same', () => {
    const f = { kind: 'tweet', source: '@iran', q: 'strait of hormuz', list: 'Middle East', hours: 168 };
    const href = filtersHref(f);
    expect(href).toBe('/browse?kind=tweet&source=%40iran&q=strait+of+hormuz&list=Middle+East&hours=168');
    expect(parseFilters(Object.fromEntries(new URL(href, 'http://x').searchParams))).toEqual(f);
  });

  it('drops what makes no sense: an unknown kind or period, a list on anything but tweets, a second value', () => {
    expect(parseFilters({ kind: 'nothing', hours: '5', list: 'x' })).toEqual({
      kind: '',
      source: '',
      q: '',
      list: '',
      hours: 24,
    });
    expect(parseFilters({ kind: 'news_article', list: 'x' }).list).toBe('');
    expect(parseFilters({ q: ['a', 'b'] }).q).toBe('a');
    expect(filtersHref({ kind: 'news_article', source: '', q: '', list: 'x', hours: 24 })).toBe(
      '/browse?kind=news_article',
    );
  });
});
