import { describe, expect, it } from 'vitest';
import { parseView, viewHref } from './params';

describe('Countries address', () => {
  it('takes a day, and ignores anything else', () => {
    expect(parseView({ date: '2026-10-24' })).toEqual({ date: '2026-10-24' });
    expect(parseView({ date: ['2026-10-24', 'x'] })).toEqual({ date: '2026-10-24' });
    expect(parseView({ date: 'yesterday' })).toEqual({});
    expect(parseView({})).toEqual({});
  });
  it('the address holds the day, and nothing for the latest', () => {
    expect(viewHref({ date: '2026-10-24' })).toBe('/countries?date=2026-10-24');
    expect(viewHref({})).toBe('/countries');
  });
});
