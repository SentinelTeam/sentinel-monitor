import { describe, expect, it } from 'vitest';
import { dailyCapUsd } from '../lib/spend';

const cap = (value?: string) => dailyCapUsd({ ANALYSIS_DAILY_CAP_USD: value });

describe('dailyCapUsd', () => {
  it('is 20 dollars when nothing is set, or the line is left empty', () => {
    expect(dailyCapUsd({})).toBe(20);
    expect(cap('')).toBe(20);
    expect(cap('  ')).toBe(20);
  });
  it('is the number written', () => {
    expect(cap('35')).toBe(35);
    expect(cap(' 7.5 ')).toBe(7.5);
    expect(cap('0')).toBe(0); // nothing may be spent
  });
  it('is no cap only for "none"', () => {
    expect(cap('none')).toBeUndefined();
    expect(cap('None')).toBeUndefined();
  });
  it('refuses anything else, so a mistyped cap never means no cap', () => {
    for (const bad of ['20usd', '$20', 'off', 'no', '20,5', '-1', 'Infinity', 'NaN']) {
      expect(() => cap(bad), bad).toThrow(/ANALYSIS_DAILY_CAP_USD is/);
    }
  });
});
