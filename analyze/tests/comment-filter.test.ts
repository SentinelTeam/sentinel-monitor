// The rule of the live filter: who is skipped, and who is asked anyway.
import { describe, expect, it } from 'vitest';
import { dropsComment } from '../lib/comment-filter';

const cfg = { cut: 0.01, auditEvery: 20 };

describe('dropsComment', () => {
  it('skips a comment scoring below the cut', () => {
    expect(dropsComment({ queueId: 7, score: 0.001 }, cfg)).toBe(true);
  });
  it('asks about a comment at or above the cut', () => {
    expect(dropsComment({ queueId: 7, score: 0.01 }, cfg)).toBe(false);
    expect(dropsComment({ queueId: 7, score: 0.9 }, cfg)).toBe(false);
  });
  it('asks anyway about every auditEvery-th comment', () => {
    expect(dropsComment({ queueId: 40, score: 0.001 }, cfg)).toBe(false);
    expect(dropsComment({ queueId: 41, score: 0.001 }, cfg)).toBe(true);
  });
  it('auditEvery 0 audits nothing', () => {
    expect(dropsComment({ queueId: 40, score: 0.001 }, { cut: 0.01, auditEvery: 0 })).toBe(true);
  });
  it('an unusable score never skips', () => {
    expect(dropsComment({ queueId: 7, score: NaN }, cfg)).toBe(false);
  });
});
