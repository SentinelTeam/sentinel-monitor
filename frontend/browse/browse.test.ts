import { describe, expect, it } from 'vitest';
import type { BrowseItem } from '../../api/contract';
import { addPage, excerpt } from './browse';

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
