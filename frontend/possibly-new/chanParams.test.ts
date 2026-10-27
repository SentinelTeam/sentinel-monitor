import { describe, expect, it } from 'vitest';
import { chanHref, parseChanView } from './chanParams';

describe('the address of the 4chan list', () => {
  it('has defaults that are left out of the address', () => {
    expect(parseChanView({})).toEqual({ days: 7, board: '' });
    expect(chanHref({ days: 7, board: '' })).toBe('/possibly-new/chan');
  });

  it('keeps a period of the list and a board, and drops what makes no sense', () => {
    expect(parseChanView({ days: '3', board: '/biz' })).toEqual({ days: 3, board: 'biz' });
    expect(parseChanView({ days: '99', board: ['g', 'k'] })).toEqual({ days: 7, board: 'g' });
    expect(chanHref({ days: 3, board: 'biz' })).toBe('/possibly-new/chan?days=3&board=biz');
  });
});
