import { describe, expect, it } from 'vitest';
import { fillFromPool, fillToMin, orderTop, overBar, poolFor, scaledCount } from '../lib/top';

const scored = (...severities: number[]) => severities.map((severity, i) => ({ id: `p${i + 1}`, severity }));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('overBar', () => {
  const rule = { bar: 9, min: 3, max: 5 };
  it('takes everything at the bar or above, most severe first: a heavy day has a longer top', () => {
    expect(ids(overBar(scored(7, 9, 10, 8, 9, 9), rule))).toEqual(['p3', 'p2', 'p5', 'p6']);
  });
  it('takes the most severe when fewer than the minimum reach the bar', () => {
    expect(ids(overBar(scored(6, 9, 7, 8), rule))).toEqual(['p2', 'p4', 'p3']);
    expect(ids(overBar(scored(6, 7), rule))).toEqual(['p2', 'p1']); // and all there is when there are fewer than that
  });
  it('never takes more than the maximum', () => {
    expect(overBar(scored(9, 9, 9, 9, 9, 9, 10), rule)).toHaveLength(5);
    expect(overBar(scored(9, 9, 9, 9, 9, 9, 10), rule)[0]!.id).toBe('p7');
  });
});

describe('scaledCount', () => {
  const rule = { base: 10, min: 5, max: 20 };
  it('is the base in a usual week, more in a heavy one, fewer in a quiet one', () => {
    expect(scaledCount(40, [36, 44, 40, 50], rule)).toBe(10); // the median of the weeks before is 42
    expect(scaledCount(64, [36, 56], rule)).toBe(14);
    expect(scaledCount(29, [56, 64, 44, 32], rule)).toBe(6);
  });
  it('stays between the minimum and the maximum', () => {
    expect(scaledCount(3, [40, 40], rule)).toBe(5);
    expect(scaledCount(200, [40, 40], rule)).toBe(20);
  });
  it('is the base when there is no earlier week to compare with', () => {
    expect(scaledCount(40, [], rule)).toBe(10);
    expect(scaledCount(40, [0, 0], rule)).toBe(10);
  });
});

describe('poolFor', () => {
  it('is what reaches the bar, or everything when too few reach it', () => {
    expect(ids(poolFor(scored(8, 9, 10, 7), 9, 2))).toEqual(['p3', 'p2']);
    expect(ids(poolFor(scored(8, 9, 10, 7), 9, 3))).toEqual(['p3', 'p2', 'p1', 'p4']);
  });
});

describe('orderTop', () => {
  const allowed = scored(10, 9, 9);
  it('keeps the order asked, without what was not allowed or repeated, up to the number', () => {
    expect(orderTop(['p3', 'x', 'p1', 'p3'], allowed)).toEqual(['p3', 'p1']);
    expect(orderTop(['p3', 'p2', 'p1'], allowed, 2)).toEqual(['p3', 'p2']);
  });
  it('falls back to the allowed ones when the answer has none of them', () => {
    expect(orderTop([], allowed)).toEqual(['p1', 'p2', 'p3']);
    expect(orderTop(['x'], allowed, 2)).toEqual(['p1', 'p2']);
  });
});

describe('fillToMin', () => {
  const all = scored(9, 9, 8, 8, 7, 6);
  const candidates = all.slice(0, 3);
  it('adds the next most severe that were not candidates when repeats left the top under the minimum', () => {
    expect(fillToMin(['p2', 'p1'], candidates, all, 3)).toEqual(['p2', 'p1', 'p4']); // p3 was offered and left out: it stays out
    expect(fillToMin(['p1'], candidates, all, 6)).toEqual(['p1', 'p4', 'p5', 'p6']); // and no more than there is
  });
  it('leaves a top at the minimum or over as it is', () => {
    expect(fillToMin(['p3', 'p2', 'p1'], candidates, all, 3)).toEqual(['p3', 'p2', 'p1']);
  });
});

describe('fillFromPool', () => {
  const pool = scored(9, 10, 9, 9, 9);
  it('adds the most severe candidates the model did not choose when its answer is under the minimum', () => {
    expect(fillFromPool(['p4'], pool, 3)).toEqual(['p4', 'p2', 'p1']); // p2 is at 10; then the first at 9
    expect(fillFromPool([], pool, 2)).toEqual(['p2', 'p1']);
  });
  it('leaves an answer at the minimum or over as it is, and adds no more than the pool has', () => {
    expect(fillFromPool(['p5', 'p4', 'p3'], pool, 3)).toEqual(['p5', 'p4', 'p3']);
    expect(fillFromPool(['p1'], scored(9, 9), 4)).toEqual(['p1', 'p2']);
  });
});
