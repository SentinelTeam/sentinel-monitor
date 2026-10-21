import { describe, expect, it } from 'vitest';
import type { MapCountry } from '../../api/contract';
import { buildShading, canCompare, changeStep, sequentialBreaks, sequentialStep } from './scale';

const c = (code: string, items: number, important = 0, previous: number | null = null): MapCountry => ({ code, numeric: null, name: code, items, important, previous });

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

describe('changeStep', () => {
  it('is the same distance each way: a ratio and its inverse', () => {
    for (const [a, b] of [[300, 100], [150, 100], [120, 100]] as const) {
      expect(changeStep(a, b)).toBe(-changeStep(b, a)!);
    }
  });

  it('says double or more, more, a little more, about the same, and the same down', () => {
    expect(changeStep(200, 100)).toBe(3);
    expect(changeStep(150, 100)).toBe(2);
    expect(changeStep(120, 100)).toBe(1);
    expect(changeStep(100, 100)).toBe(0);
    expect(changeStep(105, 100)).toBe(0);
    expect(changeStep(80, 100)).toBe(-1);
    expect(changeStep(60, 100)).toBe(-2);
    expect(changeStep(40, 100)).toBe(-3);
  });

  it('says nothing when there are too few items, and treats an item with no earlier one as growth', () => {
    expect(changeStep(5, 1)).toBeNull();
    expect(changeStep(25, 0)).toBe(3);
    expect(changeStep(0, 25)).toBe(-3);
  });
});

describe('buildShading', () => {
  const countries = [c('USA', 3000, 1800, 2800), c('IRN', 1000, 700, 500), c('KEN', 190, 168, 400), c('FJI', 3, 0, 2)];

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

  it('shades the change in two hues, blank when too few, and says the percent on hover', () => {
    const s = buildShading(countries, 'change', 7);
    expect(s.classOf(countries[1]!)).toBe('dp3'); // 1000 against 500
    expect(s.classOf(countries[2]!)).toBe('dn3'); // 190 against 400
    expect(s.classOf(countries[0]!)).toBe('d0'); // 3000 against 2800
    expect(s.classOf(countries[3]!)).toBe('none');
    expect(s.text(countries[1]!)).toContain('+100%');
    expect(s.text(countries[3]!)).toContain('too few');
    expect(s.legend.steps).toHaveLength(7);
    expect(s.legend.steps[6]?.label).toBe('double or more');
  });
});

describe('canCompare', () => {
  it('needs an earlier period with some items', () => {
    expect(canCompare([c('USA', 100, 0, 0), c('IRN', 50, 0, 0)])).toBe(false);
    expect(canCompare([c('USA', 100, 0, 150), c('IRN', 50, 0, 60)])).toBe(true);
    expect(canCompare([c('USA', 100, 0, null)])).toBe(false);
  });
});
