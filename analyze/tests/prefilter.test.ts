// The rule for short comments under a rejected post: who is skipped, and who is asked anyway.
import { describe, expect, it } from 'vitest';
import { skipsComment, type PrefilterConfig } from '../lib/prefilter';

const cfg: PrefilterConfig = { enabled: true, maxChars: 100, auditEvery: 50 };
const c = (over: Partial<{ queueId: number; chars: number; postRejected: boolean }> = {}) => ({
  queueId: 7,
  chars: 40,
  postRejected: true,
  ...over,
});

describe('skipsComment', () => {
  it('skips a short comment under a rejected post', () => {
    expect(skipsComment(c(), cfg)).toBe(true);
  });

  it('asks about a comment whose post was not rejected (passed, or no verdict yet)', () => {
    expect(skipsComment(c({ postRejected: false }), cfg)).toBe(false);
  });

  it('skips only comments shorter than the limit: the limit itself is asked', () => {
    expect(skipsComment(c({ chars: 99 }), cfg)).toBe(true);
    expect(skipsComment(c({ chars: 100 }), cfg)).toBe(false);
    expect(skipsComment(c({ chars: 0 }), cfg)).toBe(true);
  });

  it('asks about every auditEvery-th comment anyway, by queue id', () => {
    expect(skipsComment(c({ queueId: 100 }), cfg)).toBe(false);
    expect(skipsComment(c({ queueId: 50 }), cfg)).toBe(false);
    expect(skipsComment(c({ queueId: 51 }), cfg)).toBe(true);
    expect(skipsComment(c({ queueId: 100 }), { ...cfg, auditEvery: 0 })).toBe(true); // 0: no audit
  });

  it('does nothing when switched off', () => {
    expect(skipsComment(c(), { ...cfg, enabled: false })).toBe(false);
  });

  it('about 2% of what it would skip is asked anyway, so a miss can be measured', () => {
    let asked = 0;
    for (let id = 1; id <= 10_000; id++) if (!skipsComment(c({ queueId: id }), cfg)) asked++;
    expect(asked).toBe(200);
  });
});
