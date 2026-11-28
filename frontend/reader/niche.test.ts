import { describe, expect, it } from 'vitest';
import { byPlace, nicheFamilies, pickFrom } from './niche';

const row = (id: string, source: string, importance: number, publishedAt = '2026-11-25T10:00:00.000Z') => ({
  id,
  source,
  importance,
  publishedAt,
});
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const self = <R>(r: R) => r;
const BOARDS = ['4chan', 'hn', 'rss:ecns'];
const ALL = { max: 10, perSource: 2 };

describe('pickFrom', () => {
  it('takes only the sources asked for', () => {
    const rows = [
      row('a', 'gdelt', 9),
      row('b', 'rss:ecns', 6),
      row('c', '@Reuters', 9),
      row('d', '4chan/k', 6),
      row('e', 'arxiv', 9),
    ];
    expect(ids(pickFrom(rows, self, BOARDS, ALL))).toEqual(['b', 'd']);
  });

  it('gives every source its best item before any gets a second, and no more of one than allowed', () => {
    const rows = [
      row('h1', 'hn', 9),
      row('h2', 'hn', 9),
      row('h3', 'hn', 9),
      row('c1', '4chan/g', 6),
      row('c2', '4chan/k', 6), // boards are one source
      row('e1', 'rss:ecns', 7),
    ];
    // room for four: the best of each (h1, e1, c1), then one second item, the most important (h2)
    expect(ids(pickFrom(rows, self, BOARDS, { max: 4, perSource: 2 }))).toEqual(['h1', 'h2', 'e1', 'c1']);
    // room for all: still no third Hacker News item
    expect(ids(pickFrom(rows, self, BOARDS, ALL))).toEqual(['h1', 'h2', 'e1', 'c1', 'c2']);
  });

  it('with more sources than room, keeps the most important first items', () => {
    const rows = [row('c', '4chan/k', 6), row('h', 'hn', 8), row('e', 'rss:ecns', 7)];
    expect(ids(pickFrom(rows, self, BOARDS, { max: 2, perSource: 2 }))).toEqual(['h', 'e']);
  });

  it('orders equal importance by newest', () => {
    const rows = [
      row('old', 'hn', 7, '2026-11-25T08:00:00.000Z'),
      row('new', '4chan/k', 7, '2026-11-25T12:00:00.000Z'),
    ];
    expect(ids(pickFrom(rows, self, BOARDS, ALL))).toEqual(['new', 'old']);
  });

  it('counts an article collected twice once', () => {
    const rows = [
      { ...row('a', 'hn', 8), url: 'https://x.example/1' },
      { ...row('b', 'hn', 8), url: 'https://x.example/1' },
      { ...row('c', 'hn', 7), url: 'https://x.example/2' },
      { ...row('d', '4chan/k', 6), url: null },
      { ...row('e', '4chan/k', 6), url: null }, // no address: not the same article
    ];
    expect(ids(pickFrom(rows, self, BOARDS, ALL))).toEqual(['a', 'c', 'd', 'e']);
  });
});

describe('nicheFamilies', () => {
  it('gives each family its own items, and leaves out a family with none', () => {
    const rows = [
      { id: 'x', item: row('x', 'rss:scmp-china', 8) },
      { id: 'y', item: row('y', 'hn', 9) },
      { id: 'z', item: row('z', 'gdelt', 9) }, // not a smaller source
      { id: 'w', item: row('w', 'gmw', 6) },
    ];
    expect(nicheFamilies(rows, (r) => r.item, ALL).map((fam) => [fam.key, ids(fam.rows)])).toEqual([
      ['chinese', ['x', 'w']],
      ['boards', ['y']],
    ]);
  });
});

describe('byPlace', () => {
  it('groups the items by their point, in the order of its best item, and leaves out an item in no point', () => {
    const rows = [
      { id: 'a', point: 'chn.2' },
      { id: 'b', point: 'chn.1' },
      { id: 'c', point: undefined },
      { id: 'd', point: 'chn.2' },
    ];
    expect(byPlace(rows, (r) => r.point).map((p) => [p.place, ids(p.rows)])).toEqual([
      ['chn.2', ['a', 'd']],
      ['chn.1', ['b']],
    ]);
  });
});
