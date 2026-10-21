import { describe, expect, it } from 'vitest';
import { adaptInterval, type JobResult } from '../scheduler';

const result = (over: Partial<JobResult>): JobResult => ({
  newItems: 37,
  requests: 1,
  truncated: false,
  baseline: false,
  detail: '',
  ...over,
});
const MIN = 60;

describe('reddit adaptInterval', () => {
  it('keeps the interval when a poll brings about the target (37)', () => {
    expect(adaptInterval(30 * MIN, 1, result({ newItems: 37 }))).toBe(30 * MIN);
  });
  it('slows down on quiet polls, at most ×2', () => {
    expect(adaptInterval(30 * MIN, 1, result({ newItems: 0 }))).toBe(60 * MIN);
  });
  it('speeds up on busy polls, at most ÷2', () => {
    expect(adaptInterval(30 * MIN, 1, result({ newItems: 500 }))).toBe(15 * MIN);
  });
  it('halves when the poll hit the page limit', () => {
    expect(adaptInterval(40 * MIN, 1, result({ newItems: 500, truncated: true }))).toBe(20 * MIN);
  });
  it("stays inside the tier's range", () => {
    expect(adaptInterval(9 * MIN, 0, result({ newItems: 0 }))).toBe(10 * MIN); // tier 0 max
    expect(adaptInterval(11 * MIN, 1, result({ newItems: 500 }))).toBe(10 * MIN); // tier 1 min
  });
  it('leaves a first (baseline) poll alone: a full page says nothing about pace', () => {
    expect(adaptInterval(30 * MIN, 1, result({ newItems: 100, baseline: true }))).toBe(30 * MIN);
  });
});
