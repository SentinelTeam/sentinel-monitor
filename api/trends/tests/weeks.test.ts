import { describe, expect, it } from 'vitest';
import { buildTrends, FIRST_WEEK, lastWeeks, THRESHOLDS, weekAfter } from '../weeks';

describe('lastWeeks', () => {
  it('gives the Mondays of the weeks that are over, oldest first', () => {
    // Wednesday 30 December 2026: its own week (from Monday the 28th) is not over.
    expect(lastWeeks(3, new Date('2026-12-30T10:00:00Z'))).toEqual(['2026-12-07', '2026-12-14', '2026-12-21']);
  });

  it('on a Monday the week that ended yesterday is the last one, and on a Sunday the week is not over yet', () => {
    expect(lastWeeks(1, new Date('2026-12-28T00:00:00Z'))).toEqual(['2026-12-21']);
    expect(lastWeeks(1, new Date('2026-12-27T23:59:00Z'))).toEqual(['2026-12-14']);
  });

  it('never goes before the first week that can be compared', () => {
    const weeks = lastWeeks(26, new Date('2026-12-28T00:00:00Z'));
    expect(weeks[0]).toBe(FIRST_WEEK);
    expect(weeks).toHaveLength(9);
    expect(lastWeeks(4, new Date('2026-10-20T00:00:00Z'))).toEqual([]);
  });

  it('weekAfter is the day a week ends before', () => {
    expect(weekAfter('2026-12-21')).toBe('2026-12-28');
  });
});

describe('buildTrends', () => {
  const weeks = ['2026-12-14', '2026-12-21'];

  it('counts an item at every threshold it reaches', () => {
    const { topics, thresholds } = buildTrends(weeks, [
      { week: '2026-12-21', topic: 'ai', importance: 6, items: 10 },
      { week: '2026-12-21', topic: 'ai', importance: 8, items: 3 },
      { week: '2026-12-21', topic: 'ai', importance: 10, items: 1 },
      { week: '2026-12-14', topic: 'ai', importance: 9, items: 2 },
    ]);
    expect(thresholds).toEqual(THRESHOLDS);
    expect(topics.find((t) => t.key === 'ai')).toEqual({
      key: 'ai',
      name: 'AI',
      counts: [
        [2, 14], // 6 or more
        [2, 4], // 7 or more
        [2, 4], // 8 or more
        [2, 1], // 9 or more
      ],
    });
  });

  it('has every topic, with zeros where nothing was kept', () => {
    const { topics } = buildTrends(weeks, []);
    expect(topics.map((t) => t.key)).toContain('nuclear');
    expect(topics.every((t) => t.counts.every((row) => row.join() === '0,0'))).toBe(true);
  });

  it('leaves out a row of a week or a topic that was not asked for', () => {
    const { topics } = buildTrends(weeks, [
      { week: '2026-11-02', topic: 'ai', importance: 9, items: 5 },
      { week: '2026-12-21', topic: 'country:IRN', importance: 9, items: 5 },
    ]);
    expect(topics.flatMap((t) => t.counts.flat()).reduce((a, b) => a + b, 0)).toBe(0);
  });
});
