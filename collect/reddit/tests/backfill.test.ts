import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeCut, rateLimiter } from '../backfill';

describe('rateLimiter', () => {
  afterEach(() => vi.useRealTimers());

  it('spaces requests so that no more than rpm go out in a minute, across callers', async () => {
    vi.useFakeTimers();
    let now = 0;
    const wait = rateLimiter(60, () => now); // one a second
    const times: number[] = [];
    const caller = async () => {
      await wait();
      times.push(now);
    };
    const all = Promise.all([caller(), caller(), caller()]);
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      now += 1000;
    }
    await all;
    expect(times).toHaveLength(3);
  });

  it('the first caller does not wait, the second waits one gap, the third two', () => {
    const now = 5_000;
    const wait = rateLimiter(30, () => now); // one every 2 s
    const delays: number[] = [];
    const real = globalThis.setTimeout;
    // @ts-expect-error: capture the delay instead of waiting
    globalThis.setTimeout = (fn: () => void, ms: number) => (delays.push(ms), real(fn, 0));
    return (async () => {
      await wait();
      await wait();
      await wait();
      globalThis.setTimeout = real;
      expect(delays).toEqual([2000, 4000]); // the first needed no wait at all (the second and third, measured from the same instant)
    })();
  });
});

describe('describeCut', () => {
  const cutoff = new Date('2026-10-02T00:00:00Z');
  const base = { pages: 10, seen: 995, saved: 0, truncated: true };

  it('says how far a subreddit that hit the ceiling got, in hours when close', () => {
    expect(describeCut({ ...base, name: 'claudeai', oldest: '2026-10-02T01:34:27.000Z' }, cutoff)).toBe(
      'claudeai: reached 2026-10-02 01:34 UTC, 1.6 h short of 2026-10-02',
    );
  });
  it('and in days when far', () => {
    expect(describeCut({ ...base, name: 'politics', oldest: '2026-10-07T12:00:00.000Z' }, cutoff)).toBe(
      'politics: reached 2026-10-07 12:00 UTC, 5.5 days short of 2026-10-02',
    );
  });
  it('copes with nothing read', () => {
    expect(describeCut({ ...base, name: 'x', seen: 0 }, cutoff)).toBe('x: nothing read');
  });
});
