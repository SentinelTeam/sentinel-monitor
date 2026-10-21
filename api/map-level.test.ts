import { describe, expect, it } from 'vitest';
import { CRITICAL_DAYS, CRITICAL_SOURCES, levelOf, recentDays } from './map-level';

describe('levelOf', () => {
  it('is Critical when enough independent sources rated an item 9 or 10 lately', () => {
    expect(levelOf({ maxImportance: 9, rated9: 40, sources: CRITICAL_SOURCES })).toBe('critical');
    expect(levelOf({ maxImportance: 10, rated9: 200, sources: 96 })).toBe('critical');
  });

  it('is only High for a 9 or 10 that fewer sources say, or that is not recent: a lone 10 does not make a country Critical', () => {
    expect(levelOf({ maxImportance: 10, rated9: 1, sources: 1 })).toBe('high');
    expect(levelOf({ maxImportance: 9, rated9: 30, sources: CRITICAL_SOURCES - 1 })).toBe('high');
    expect(levelOf({ maxImportance: 9, rated9: 12, sources: 0 })).toBe('high'); // all of them older than the recent days
  });

  it('is Medium for a highest item of 7 or 8, and Low for 6', () => {
    expect(levelOf({ maxImportance: 8, rated9: 0, sources: 0 })).toBe('medium');
    expect(levelOf({ maxImportance: 7, rated9: 0, sources: 0 })).toBe('medium');
    expect(levelOf({ maxImportance: 6, rated9: 0, sources: 0 })).toBe('low');
  });
});

describe('recentDays', () => {
  it('is the last 3 days, or the whole period when that is shorter', () => {
    expect(CRITICAL_DAYS).toBe(3);
    expect([1, 3, 7, 30].map(recentDays)).toEqual([1, 3, 3, 3]);
  });
});
