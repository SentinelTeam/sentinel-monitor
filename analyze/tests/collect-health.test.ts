import { describe as suite, expect, it } from 'vitest';
import { ageText, describe } from '../lib/collect-health';

const now = new Date('2026-10-10T12:00:00Z');
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

suite('collector freshness', () => {
  it('says how old the last row is, in sensible units', () => {
    expect(ageText(2)).toBe('2 min');
    expect(ageText(120)).toBe('2.0 h');
    expect(ageText(2 * 24 * 60)).toBe('2 d');
  });
  it('is fine within the allowed time and stale after it', () => {
    expect(describe(ago(10), now, 'reddit comments')).toEqual({ text: 'reddit comments 10 min', stale: false });
    expect(describe(ago(500), now, 'tweets')).toEqual({
      text: 'tweets 8.3 h STALE (expected within 3.0 h)',
      stale: true,
    });
  });
  it('a collector with no rows at all is stale', () => expect(describe(null, now, 'news').stale).toBe(true));
});
