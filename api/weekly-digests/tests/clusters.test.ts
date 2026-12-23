import { expect, test } from 'vitest';
import { deskBlocks } from '../clusters';

// Two subjects, far apart: four storylines close to each, at a small angle from one another.
const near = (axis: number, n: number): number[] => {
  const v = [0, 0, 0.02 * n];
  v[axis] = 1;
  return v;
};
const lines = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `military.${n}`, severity: n }));
// Odd storylines are about one subject, even ones about the other: shuffled, as in a desk ordered by severity.
const vectors = new Map(lines.map((l, i) => [l.id, near(i % 2, i)] as const));

test('a desk comes back as blocks of similar storylines, the most severe first in each', () => {
  const blocks = deskBlocks(lines, vectors);
  expect(blocks.map((b) => b.join(' ')).sort()).toEqual([
    'military.7 military.5 military.3 military.1',
    'military.8 military.6 military.4 military.2',
  ]);
});

test('a storyline without a vector is in no block, and a desk too small to have two blocks has none', () => {
  const some = new Map(vectors);
  some.delete('military.8');
  expect(deskBlocks(lines, some).flat()).not.toContain('military.8');
  expect(deskBlocks(lines, some).flat()).toHaveLength(7);
  expect(deskBlocks(lines.slice(0, 5), vectors)).toEqual([]);
  expect(deskBlocks(lines, new Map())).toEqual([]);
});
