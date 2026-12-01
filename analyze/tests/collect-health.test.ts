import { describe as suite, expect, it } from 'vitest';
import { ageText, describe, expected } from '../lib/collect-health';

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
  it('a collector that is not meant to run is off, never stale, with rows or without', () => {
    expect(describe(null, now, 'tweets', false)).toEqual({ text: 'tweets off', stale: false });
    expect(describe(ago(5000), now, 'reddit posts', false)).toEqual({ text: 'reddit posts off', stale: false });
  });
});

suite('which collectors are meant to run', () => {
  it('the core always, whatever the profiles', () => {
    expect(expected('news', {})).toBe(true);
    expect(expected('news', { COMPOSE_PROFILES: 'reddit' })).toBe(true);
  });
  it('with no COMPOSE_PROFILES line, the core alone', () => {
    expect(expected('reddit comments', {})).toBe(false);
    expect(expected('reddit posts', { COMPOSE_PROFILES: '' })).toBe(false);
    expect(expected('tweets', {})).toBe(false);
  });
  it('a collector whose profile is in the line', () => {
    const env = { COMPOSE_PROFILES: 'reddit, chan,forums' };
    expect(expected('reddit comments', env)).toBe(true);
    expect(expected('reddit posts', env)).toBe(true);
    expect(expected('tweets', env)).toBe(false);
    expect(expected('tweets', { COMPOSE_PROFILES: 'twitter' })).toBe(true);
  });
});
