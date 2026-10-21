import { describe, expect, it } from 'vitest';
import { ASK } from '../config';
import { cleanCitations, describeAsks, estimateUsd, summaryNote } from '../lib/ask';

describe('estimateUsd', () => {
  it('is one filter call per batch of 25 plus the summary', () => {
    expect(estimateUsd(5108)).toBeCloseTo(205 * ASK.filterCallUsd + ASK.summaryUsd, 3);
    expect(estimateUsd(25)).toBeCloseTo(ASK.filterCallUsd + ASK.summaryUsd, 3);
    expect(estimateUsd(26)).toBeCloseTo(2 * ASK.filterCallUsd + ASK.summaryUsd, 3);
  });

  it('is about 74 cents at the limit, and nothing for nothing', () => {
    expect(estimateUsd(ASK.maxTweets)).toBeCloseTo(0.74, 2);
    expect(estimateUsd(0)).toBe(0);
  });
});

describe('cleanCitations', () => {
  const offered = new Set(['t1', 't2', 't3']);

  it('keeps the markers that name a tweet that was shown, and lists them in order of appearance', () => {
    const r = cleanCitations('A claim [t2][t1]. Another [t2]. A third [t3].', offered);
    expect(r.text).toBe('A claim [t2][t1]. Another [t2]. A third [t3].');
    expect(r.cited).toEqual(['t2', 't1', 't3']);
  });

  it('takes out a marker that names a tweet that was not shown, without leaving a gap before the full stop', () => {
    const r = cleanCitations('Invented [t99] . Real [t1][t98].', offered);
    expect(r.text).toBe('Invented. Real [t1].');
    expect(r.cited).toEqual(['t1']);
  });

  it('leaves other brackets alone', () => {
    expect(cleanCitations('The [sic] word and [1].', offered).text).toBe('The [sic] word and [1].');
  });
});

describe('summaryNote', () => {
  it('says when older tweets are left out', () => {
    expect(summaryNote(10)).toContain('all of them');
    expect(summaryNote(ASK.summaryMax + 1)).toContain(`newest ${ASK.summaryMax}`);
  });
});

describe('describeAsks', () => {
  it('says none when there are none', () => {
    expect(describeAsks([], [], [])).toEqual(['ASKS    none yet']);
  });

  it('counts by status in the order of their life, and shows how far the running ones are', () => {
    const lines = describeAsks(
      [
        { status: 'done', n: 12 },
        { status: 'filtering', n: 1 },
        { status: 'failed', n: 2 },
      ],
      [{ id: 14, status: 'filtering', processed: 1250, total: 4000 }],
      [{ id: 9, error: 'not JSON' }],
    );
    expect(lines).toEqual([
      'ASKS    filtering 1 · done 12 · failed 2',
      '        running: #14 filtering 1,250/4,000',
      '        failed lately: #9 not JSON',
    ]);
  });

  it('points at the worker when an ask is queued', () => {
    const lines = describeAsks(
      [{ status: 'queued', n: 1 }],
      [{ id: 3, status: 'queued', processed: 0, total: 80 }],
      [],
    );
    expect(lines.at(-1)).toContain('`asks` service');
  });
});
