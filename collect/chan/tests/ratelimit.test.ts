import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLimiter } from '../ratelimit';

// A clock that only moves when somebody sleeps, so the test takes no time.
function fakeClock() {
  const clock = {
    t: 1_000_000,
    slept: [] as number[],
    now: () => clock.t,
    sleep: async (ms: number) => void ((clock.t += ms), clock.slept.push(ms)),
  };
  return clock;
}

describe('createLimiter', () => {
  afterEach(() => vi.useRealTimers());

  it('lets the first request go at once and spaces the next ones by the gap', async () => {
    const clock = fakeClock();
    const limiter = createLimiter(1100, clock);
    const starts: number[] = [];
    for (let i = 0; i < 4; i++) {
      await limiter.wait();
      starts.push(clock.now());
    }
    expect(starts.map((t) => t - starts[0]!)).toEqual([0, 1100, 2200, 3300]);
  });

  it('spaces out callers that wait at the same time: each gets its own slot', async () => {
    // Real timers, made fake, because the callers sleep at the same time and a clock that moves only on sleep cannot show that.
    vi.useFakeTimers();
    const limiter = createLimiter(1100);
    const t0 = Date.now();
    const starts: number[] = [];
    const callers = [1, 2, 3].map(async () => {
      await limiter.wait();
      starts.push(Date.now() - t0);
    });
    await vi.advanceTimersByTimeAsync(2300);
    await Promise.all(callers);
    expect(starts).toEqual([0, 1100, 2200]);
  });

  it('does not make a request wait when the last one was long ago', async () => {
    const clock = fakeClock();
    const limiter = createLimiter(1100, clock);
    await limiter.wait();
    clock.t += 60_000;
    await limiter.wait();
    expect(clock.slept).toEqual([]);
  });

  it('never lets two requests start less than the gap apart, even when work happens between them', async () => {
    const clock = fakeClock();
    const limiter = createLimiter(1100, clock);
    await limiter.wait();
    clock.t += 300; // a request that took 300 ms
    await limiter.wait();
    expect(clock.slept).toEqual([800]);
  });
});
