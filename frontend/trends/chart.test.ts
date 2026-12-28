import { describe, expect, it } from 'vitest';
import { bars, BASE, change, percentLabel, TOP } from './chart';
import { parseView, trendsHref } from './params';

describe('bars', () => {
  it('stand on the base, the tallest reaching the top, and only the newest is marked', () => {
    const b = bars([50, 100, 0], 100);
    expect(b.map((x) => x.height)).toEqual([50, 100, 0]);
    expect(b[1]).toMatchObject({ y: TOP, last: false });
    expect(b[0]!.y + b[0]!.height).toBe(BASE);
    expect(b.map((x) => x.last)).toEqual([false, false, true]);
  });

  it('a week with a few items still shows, and a week with none does not', () => {
    expect(bars([1, 0], 5000).map((x) => x.height)).toEqual([2, 0]);
  });

  it('on a shared scale a small topic stays small', () => {
    expect(bars([100], 1000)[0]!.height).toBe(10);
  });

  it('do not overlap, however many weeks there are', () => {
    for (const weeks of [1, 9, 26]) {
      const b = bars(
        Array.from({ length: weeks }, () => 1),
        1,
      );
      b.slice(1).forEach((x, i) => expect(x.x).toBeGreaterThanOrEqual(b[i]!.x + b[i]!.width));
      expect(b.at(-1)!.x + b.at(-1)!.width).toBeLessThanOrEqual(360);
    }
  });
});

describe('change', () => {
  it('compares last week with the average of the four weeks before', () => {
    expect(change([999, 100, 200, 100, 200, 300])).toEqual({ before: 150, percent: 100 });
    expect(change([200, 200, 200, 200, 100])).toEqual({ before: 200, percent: -50 });
  });

  it('uses the weeks there are when they are fewer than four, and says nothing with no week before', () => {
    expect(change([10, 20])).toEqual({ before: 10, percent: 100 });
    expect(change([10])).toBeNull();
    expect(change([])).toBeNull();
  });

  it('gives no percentage when the weeks before had nothing', () => {
    expect(change([0, 0, 5])).toEqual({ before: 0, percent: null });
  });

  it('writes the percentage with its sign', () => {
    expect([15, -28, 0].map(percentLabel)).toEqual(['+15%', '−28%', '0%']);
  });
});

describe('the address', () => {
  it('holds the importance and the scale, and leaves the defaults out', () => {
    expect(parseView({})).toEqual({ min: 8, scale: 'own' });
    expect(parseView({ min: '6', scale: 'same' })).toEqual({ min: 6, scale: 'same' });
    expect(parseView({ min: '5', scale: 'log' })).toEqual({ min: 8, scale: 'own' });
    expect(trendsHref({ min: 8, scale: 'own' })).toBe('/trends');
    expect(trendsHref({ min: 9, scale: 'same' })).toBe('/trends?min=9&scale=same');
  });
});
