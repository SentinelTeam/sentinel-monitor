import { describe, expect, it } from 'vitest';
import { joinMarked, markedFileName, parseMarked, toggleMarked, type Marked } from './marked';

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

describe('joinMarked', () => {
  it('writes a title, then each item in the order marked, with a rule between them', () => {
    expect(joinMarked([m('a'), m('b')], '2026-10-13')).toBe([
      '# Marked items\n\n2 items, from the Sentinel digest, 2026-10-13.\n',
      '### a\n\ntext\n',
      '### b\n\ntext\n',
    ].join('\n---\n\n'));
  });
  it('says "1 item" for one', () => {
    expect(joinMarked([m('a')], '2026-10-13')).toContain('1 item,');
  });
});

describe('markedFileName', () => {
  it('has the date', () => expect(markedFileName('2026-10-13')).toBe('sentinel-marked-2026-10-13.md'));
});
