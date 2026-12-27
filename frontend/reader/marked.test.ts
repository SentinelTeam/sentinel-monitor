import { describe, expect, it } from 'vitest';
import {
  actionOf,
  itemIds,
  joinMarked,
  markedFileName,
  markedSplit,
  onlyKind,
  parseMarked,
  reportOf,
  threatGroups,
  toggleMarked,
  type Marked,
} from './marked';

const m = (id: string, desk = 'Military', headline = id): Marked => ({
  id,
  headline,
  desk,
  texts: { plain: `${headline}\ntext\nThreat: ${desk}\n`, markdown: `### ${headline}\n\ntext\n` },
});

describe('parseMarked', () => {
  it('reads what was stored', () => {
    expect(parseMarked(JSON.stringify([m('a')]))).toEqual([m('a')]);
  });
  it('gives an empty list for nothing, for broken JSON and for the wrong shape', () => {
    expect(parseMarked(null)).toEqual([]);
    expect(parseMarked('{nope')).toEqual([]);
    expect(parseMarked('{"id":"a"}')).toEqual([]);
  });
  it('drops entries that are not complete and keeps the rest', () => {
    const half = { id: 'h', headline: 'h', desk: 'Nuclear', texts: { plain: 'only one format' } };
    expect(parseMarked(JSON.stringify([m('a'), { id: 'b' }, null, 7, half, m('c')]))).toEqual([m('a'), m('c')]);
  });
  it('keeps a mark made before there were two formats: its one text in both, no threat', () => {
    const old = { id: 'day:2026-10-12:x', headline: 'Old', markdown: '### Old\n\ntext\n' };
    expect(parseMarked(JSON.stringify([old]))).toEqual([
      { id: old.id, headline: 'Old', desk: '', texts: { plain: old.markdown, markdown: old.markdown } },
    ]);
  });
});

describe('toggleMarked', () => {
  it('adds a new mark last and removes one that is already there', () => {
    const one = toggleMarked([], m('a'));
    const two = toggleMarked(one, m('b'));
    expect(two.map((x) => x.id)).toEqual(['a', 'b']);
    expect(toggleMarked(two, m('a')).map((x) => x.id)).toEqual(['b']);
  });
  it('does not change the list it is given', () => {
    const list = [m('a')];
    toggleMarked(list, m('b'));
    expect(list).toEqual([m('a')]);
  });
});

const day = (n: string, desk = 'Military') => m(`day:2026-10-12:${n}`, desk, n);
const week = (n: string, desk = 'Military') => m(`/digest/week/2026-10-09:${n}`, desk, n);

describe('threatGroups', () => {
  it('orders the threats as the desks are defined, then other desks alphabetically, then Other; each group in the order marked', () => {
    const list = [
      m('a', 'Iran'),
      m('b', 'Nuclear'),
      m('c', ''),
      m('d', 'AI'),
      m('e', 'Nuclear'),
      m('f', 'Cuba'),
      m('g', 'Other'),
    ];
    expect(threatGroups(list).map((g) => [g.desk, g.items.map((x) => x.id)])).toEqual([
      ['AI', ['d']],
      ['Nuclear', ['b', 'e']],
      ['Cuba', ['f']],
      ['Iran', ['a']],
      ['Other', ['c', 'g']],
    ]);
  });
});

describe('joinMarked', () => {
  it('plain: one heading per threat, items in the order marked, a rule between the items of a threat', () => {
    expect(joinMarked([day('d1'), week('w1', 'Nuclear'), day('d2')], '2026-10-13', 'plain')).toBe(
      [
        '# Marked items\n\n3 items from the Sentinel digest, 2026-10-13.\n',
        '## Military\n\nd1\ntext\nThreat: Military\n\n---\n\nd2\ntext\nThreat: Military\n',
        '## Nuclear\n\nw1\ntext\nThreat: Nuclear\n',
      ].join('\n'),
    );
  });
  it('markdown: the same grouping with the markdown texts', () => {
    expect(joinMarked([day('d1'), week('w1', 'Nuclear'), day('d2')], '2026-10-13', 'markdown')).toBe(
      [
        '# Marked items\n\n3 items from the Sentinel digest, 2026-10-13.\n',
        '## Military\n\n### d1\n\ntext\n\n---\n\n### d2\n\ntext\n',
        '## Nuclear\n\n### w1\n\ntext\n',
      ].join('\n'),
    );
  });
  it('says "1 item" for one, and puts an item with no threat under Other', () => {
    const out = joinMarked([m('x', '')], '2026-10-13', 'plain');
    expect(out).toContain('1 item from the Sentinel digest');
    expect(out).toContain('## Other');
  });
});

describe('markedSplit', () => {
  it('counts each kind and leaves out the one that has none', () => {
    expect(markedSplit([week('a'), week('b'), week('c'), day('d'), day('e')])).toBe('3 weekly · 2 daily');
    expect(markedSplit([day('d')])).toBe('1 daily');
    expect(markedSplit([week('a')])).toBe('1 weekly');
  });
});

describe('markedFileName', () => {
  it('has the date, and the kind when the file holds only one', () => {
    expect(markedFileName('2026-10-13')).toBe('sentinel-marked-2026-10-13.md');
    expect(markedFileName('2026-10-13', 'weekly')).toBe('sentinel-marked-weekly-2026-10-13.md');
  });
});

describe('onlyKind', () => {
  it('keeps the weekly storylines or the daily points, in order', () => {
    const list = [day('d1'), week('w1'), day('d2')];
    expect(onlyKind(list, 'weekly').map((x) => x.id)).toEqual(['/digest/week/2026-10-09:w1']);
    expect(onlyKind(list, 'daily').map((x) => x.id)).toEqual(['day:2026-10-12:d1', 'day:2026-10-12:d2']);
  });
});

describe('the record of what a reader did', () => {
  it('takes the ids of the items out of their keys, each once: a daily key is the id, a weekly key has the daily report before it', () => {
    expect(itemIds(['12', '15'])).toEqual([12, 15]);
    expect(itemIds(['45/12', '46/12', '46/9'])).toEqual([12, 9]);
    expect(itemIds(['', 'x', '0', '4/', '3.5'])).toEqual([]);
  });
  it('says which point, as it read, and the items behind it', () => {
    expect(actionOf('mark', { ...m('day:2026-10-12:a', 'Military', 'Clashes'), items: [12, 15] })).toEqual({
      action: 'mark',
      target: 'day:2026-10-12:a',
      headline: 'Clashes',
      desk: 'Military',
      items: [12, 15],
    });
    expect(actionOf('download', m('a')).items).toEqual([]); // a mark made before the items were kept
  });
  it('keeps the items of a stored mark, and drops them when they are not ids', () => {
    expect(parseMarked(JSON.stringify([{ ...m('a'), items: [3, 4] }]))).toEqual([{ ...m('a'), items: [3, 4] }]);
    expect(parseMarked(JSON.stringify([{ ...m('a'), items: ['3', -1] }]))).toEqual([m('a')]);
  });
  it('writes what a point is for its element on the page, cut to what the API takes', () => {
    expect(JSON.parse(reportOf('day:2026-10-12:a', 'Clashes', 'Military', [12, 15]))).toEqual({
      target: 'day:2026-10-12:a',
      headline: 'Clashes',
      desk: 'Military',
      items: [12, 15],
    });
    expect(JSON.parse(reportOf('a', 'x'.repeat(600), 'Military', [])).headline).toHaveLength(500);
  });
});
