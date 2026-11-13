// Checking a report's citations against what the run retrieved.
import { describe, expect, it } from 'vitest';
import { cleanReport } from '../research/cite';
import { newEvidence } from '../research/tools';

const evidence = () => {
  const e = newEvidence();
  e.items.set('n1', {
    key: 'n1',
    kind: 'news_article',
    source: 'rss:test',
    title: 'T',
    summary: 'S',
    url: null,
    discussionUrl: null,
    publishedAt: '2026-11-10T00:00:00.000Z',
    lang: 'en',
    similarity: 0.6,
    copies: 1,
  });
  e.items.set('t2', { ...e.items.get('n1')!, key: 't2', kind: 'tweet' });
  e.web.set('w1', { key: 'w1', title: 'Page', url: 'https://web.example/1', description: 'D' });
  return e;
};

describe('cleanReport', () => {
  it('keeps citations of what was retrieved (items and web pages) and marks them cited', () => {
    const r = cleanReport('A claim [n1][w1]. Another [t2].', evidence());
    expect(r.text).toBe('A claim [n1][w1]. Another [t2].');
    expect(r.removed).toBe(0);
    expect(r.items.map((i) => [i.key, i.cited])).toEqual([
      ['n1', true],
      ['t2', true],
    ]);
    expect(r.web.map((w) => [w.key, w.cited])).toEqual([['w1', true]]);
  });

  it('takes out a citation of something that was never retrieved, and tidies what it leaves', () => {
    const r = cleanReport('A claim [n99] here. Another one ([w7]) too [n1] .', evidence());
    expect(r.text).toBe('A claim here. Another one too [n1].');
    expect(r.removed).toBe(2);
    expect(r.items.find((i) => i.key === 't2')!.cited).toBe(false);
  });

  it('a retrieved item that is not cited stays in the list, marked not cited (the page folds those)', () => {
    const r = cleanReport('Nothing cited.', evidence());
    expect(r.items.every((i) => !i.cited)).toBe(true);
    expect(r.items).toHaveLength(2);
  });
});
