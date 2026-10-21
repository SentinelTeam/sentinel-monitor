import { describe, expect, it } from 'vitest';
import type { MapCountry } from '../../api/contract';
import { buildShading, sequentialBreaks, sequentialStep } from './scale';

const c = (code: string, items: number, important = 0): MapCountry => ({ code, numeric: null, name: code, items, important });

describe('sequentialBreaks', () => {
  it('multiplies: a country of 120 is not in the same step as one of 3,200, nor in the palest', () => {
    const counts = [3200, 2300, 2200, 700, 120, 40, 9, 3, 1];
    const breaks = sequentialBreaks(counts);
    expect(breaks).toEqual([5, 25, 130, 640]);
    expect(counts.map((n) => sequentialStep(n, breaks))).toEqual([5, 5, 5, 5, 3, 3, 2, 1, 1]);
  });

  it('rounds to two figures, and makes fewer steps when there are few distinct values', () => {
    expect(sequentialBreaks([1, 3000]).every((b) => Number(b.toPrecision(2)) === b)).toBe(true);
    expect(sequentialBreaks([5, 5, 5, 5, 5, 5])).toEqual([]); // one step
    expect(sequentialBreaks([1, 2, 3])).toEqual([2]);
  });

  it('ignores countries with nothing, and copes with no country at all', () => {
    expect(sequentialBreaks([0, 0, 0, 4, 8])).toEqual(sequentialBreaks([4, 8]));
    expect(sequentialBreaks([])).toEqual([]);
    expect(sequentialBreaks([0, 0])).toEqual([]);
  });
});

describe('sequentialStep', () => {
  it('is 0 for nothing and counts the breaks a value has reached', () => {
    expect(sequentialStep(0, [10, 20])).toBe(0);
    expect(sequentialStep(1, [10, 20])).toBe(1);
    expect(sequentialStep(10, [10, 20])).toBe(2);
    expect(sequentialStep(99, [10, 20])).toBe(3);
  });
});

describe('buildShading', () => {
  const countries = [c('USA', 3000, 1800), c('IRN', 1000, 700), c('KEN', 190, 168), c('FJI', 3, 0)];

  it('leaves a country with nothing blank, and the rest in the steps of the heat scale', () => {
    const s = buildShading([...countries, c('NZL', 0, 0)], 'items', 7);
    expect(s.classOf(c('NZL', 0))).toBe('none');
    expect(s.classOf(countries[0]!)).toMatch(/^s[1-5]$/);
    expect(s.legend.steps.map((x) => x.cls)[0]).toBe('s1');
  });

  it('labels the steps with the numbers they stand for', () => {
    const s = buildShading([c('A', 1), c('B', 5), c('C', 10), c('D', 20), c('E', 50), c('F', 100)], 'items', 7);
    expect(s.legend.steps.map((x) => x.label)).toEqual(['1–2', '3–5', '6–15', '16–39', '40+']);
    expect(s.legend.title).toBe('Items kept, the last 7 days');
    expect(buildShading([c('A', 1)], 'items', 1).legend.title).toBe('Items kept, today');
  });
});
