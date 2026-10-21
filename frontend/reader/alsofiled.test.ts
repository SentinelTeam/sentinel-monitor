import { describe, expect, it } from 'vitest';
import { fileInBoth } from './alsoFiled';

const point = (id: string, items: string[]) => ({ id, items, headline: id, text: '' });
const items = {
  a: { scopes: ['country:USA', 'ai'] },
  b: { scopes: ['military'] },
  c: { scopes: ['ai'] },
  d: { scopes: ['country:RUS', 'ai'] },
};

describe('fileInBoth', () => {
  const sections = [
    { desk: 'country:USA', label: 'USA', points: [point('usa.1', ['a', 'b']), point('usa.2', ['b'])] },
    { desk: 'ai', label: 'AI', points: [point('ai.1', ['c'])] },
    { desk: 'country:RUS', label: 'Russia', points: [point('rus.1', ['d'])] },
  ];

  it('shows a point with an AI item in the AI section too, tagged on both copies, and leaves the others alone', () => {
    const out = fileInBoth(sections, items);
    expect(out.map((s) => s.desk)).toEqual(['country:USA', 'ai', 'country:RUS']);
    expect(out[0]!.points.map((s) => [s.point.id, s.alsoIn])).toEqual([
      ['usa.1', ['AI']],
      ['usa.2', []],
    ]);
    expect(out[1]!.points.map((s) => [s.point.id, s.home ?? null])).toEqual([
      ['ai.1', null],
      ['usa.1', 'USA'],
      ['rus.1', 'Russia'],
    ]);
    expect(out[2]!.points[0]!.alsoIn).toEqual(['AI']);
  });

  it('does not copy a point that is already in the AI section, even when its items are tagged AI', () => {
    expect(fileInBoth(sections, items)[1]!.points.filter((s) => s.point.id === 'ai.1')).toHaveLength(1);
  });

  it('makes the AI section when nothing was filed under it', () => {
    const out = fileInBoth([sections[0]!], items);
    expect(out.map((s) => s.desk)).toEqual(['country:USA', 'ai']);
    expect(out[1]!.label).toBe('AI');
    expect(out[1]!.points.map((s) => s.point.id)).toEqual(['usa.1']);
  });

  it('changes nothing when no item is tagged AI, and does not change what it is given', () => {
    const plain = [{ desk: 'military', label: 'Military', points: [point('m.1', ['b'])] }];
    expect(fileInBoth(plain, items)).toEqual([
      { desk: 'military', label: 'Military', points: [{ point: plain[0]!.points[0], alsoIn: [] }] },
    ]);
    fileInBoth(sections, items);
    expect(sections[1]!.points).toHaveLength(1);
  });

  it('copes with an item the report does not list', () => {
    expect(
      fileInBoth([{ desk: 'x', label: 'X', points: [point('x.1', ['gone'])] }], items)[0]!.points[0]!.alsoIn,
    ).toEqual([]);
  });
});
