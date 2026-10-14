// One request a second for the whole process: every request, on every board, waits its turn here first.
export interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

export interface Limiter {
  wait: () => Promise<void>;
}

// Each caller is given the next free slot, `minGapMs` after the one before, so callers that wait at the same time are
// spaced out too and not released together.
export function createLimiter(minGapMs: number, clock: Clock = realClock): Limiter {
  let nextSlot = 0;
  return {
    async wait() {
      const now = clock.now();
      const start = Math.max(now, nextSlot);
      nextSlot = start + minGapMs;
      if (start > now) await clock.sleep(start - now);
    },
  };
}
