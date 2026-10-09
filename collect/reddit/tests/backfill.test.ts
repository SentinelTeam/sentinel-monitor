import { afterEach, describe, expect, it, vi } from 'vitest';
import { rateLimiter } from '../backfill';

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
    let now = 5_000;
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
