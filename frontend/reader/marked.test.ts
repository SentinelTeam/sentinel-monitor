import { describe, expect, it } from 'vitest';
import { joinMarked, markedFileName, markedSplit, onlyKind, parseMarked, toggleMarked, type Marked } from './marked';

const m = (id: string, markdown = `### ${id}\n\ntext\n`): Marked => ({ id, headline: id, markdown });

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
    expect(parseMarked(JSON.stringify([m('a'), { id: 'b' }, null, 7, m('c')]))).toEqual([m('a'), m('c')]);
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

const day = (n: string) => m(`day:2026-10-12:${n}`, `### ${n}\n\ntext\n`);
const week = (n: string) => m(`/digest/week/2026-10-09:${n}`, `### ${n}\n\ntext\n`);

describe('joinMarked', () => {
  it('puts the weekly storylines first and the daily points after, each in the order marked', () => {
    expect(joinMarked([day('d1'), week('w1'), day('d2'), week('w2')], '2026-10-13')).toBe(
      [
        '# Marked items\n\n4 items (2 weekly storylines, 2 daily points), from the Sentinel digest, 2026-10-13.\n',
        '## Weekly storylines\n\n### w1\n\ntext\n\n---\n\n### w2\n\ntext\n',
        '## Daily points\n\n### d1\n\ntext\n\n---\n\n### d2\n\ntext\n',
      ].join('\n'),
    );
  });
  it('writes only the heading that has items, and says "1 item" for one', () => {
    const out = joinMarked([day('d1')], '2026-10-13');
    expect(out).toContain('1 item (1 daily point),');
    expect(out).toContain('## Daily points');
    expect(out).not.toContain('## Weekly storylines');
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
    expect(onlyKind(list, 'weekly').map((x) => x.headline)).toEqual(['/digest/week/2026-10-09:w1']);
    expect(onlyKind(list, 'daily').map((x) => x.id)).toEqual(['day:2026-10-12:d1', 'day:2026-10-12:d2']);
  });
});
