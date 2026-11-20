// The list of what each key in the searchers' findings is (analyze/research/sources.ts): a pure function of the keys and the evidence.
import { describe, expect, it } from 'vitest';
import type { Found } from '../lib/lookup';
import { describeKey, describeSources, keysListed, keysNamed } from '../research/sources';
import { type Evidence, newEvidence } from '../research/tools';

const item = (key: string, over: Partial<Found> = {}): Found => ({
  key,
  kind: 'news_article',
  source: 'Reuters',
  title: 'Binance says it lost $6.3B',
  summary: 'A summary.',
  url: null,
  discussionUrl: null,
  publishedAt: '2026-11-10T08:00:00.000Z',
  lang: 'en',
  similarity: null,
  copies: 1,
  ...over,
});

function evidence(): Evidence {
  const e = newEvidence();
  e.items.set('n12', item('n12'));
  e.items.set(
    'p3',
    item('p3', { kind: 'reddit_post', source: 'r/cybersecurity', title: null, summary: 'A post\nabout   the hack.' }),
  );
  e.items.set('t5', item('t5', { kind: 'tweet', source: '@FBIDallas', title: null }));
  e.items.set('x7', item('x7', { kind: 'chan_post', source: '4chan/pol' }));
  e.web.set('w3', { key: 'w3', title: 'Statement', url: 'https://www.justice.gov/news/1', description: 'D' });
  e.talk.set('d4', {
    key: 'd4',
    id: 'reddit_post:4',
    thread: { type: 'reddit', postId: 4 },
    kind: 'reddit_post',
    source: 'r/CryptoCurrency',
    author: 'someone',
    title: 'I heard it was an inside job',
    text: 'Long text',
    url: null,
    publishedAt: '2026-11-09T08:00:00.000Z',
    score: null,
  });
  return e;
}

describe('keysNamed', () => {
  it('lists each key once, in the order it first appears, across texts', () => {
    expect(keysNamed(['A [n12][w3]. B [n12] [d4].', 'C [t5], and [x7]. Not keys: [1], [n], [a12], [source].'])).toEqual(
      ['n12', 'w3', 'd4', 't5', 'x7'],
    );
    expect(keysNamed([])).toEqual([]);
  });
});

describe('describeKey', () => {
  const e = evidence();
  it('says kind, source, date and title of an item of ours, by its kind', () => {
    expect(describeKey('n12', e)).toBe('[n12] news · Reuters · 2026-11-10 · Binance says it lost $6.3B');
    expect(describeKey('t5', e)).toContain('[t5] tweet · @FBIDallas · 2026-11-10');
    expect(describeKey('x7', e)).toContain('4chan post · 4chan/pol');
    expect(describeKey('p3', e)).toBe('[p3] Reddit post · r/cybersecurity · 2026-11-10 · A post about the hack.'); // no title: the summary, on one line
  });
  it('names the host of a web page', () => {
    expect(describeKey('w3', e)).toBe('[w3] web page · justice.gov · Statement');
  });
  it('marks a discussion as a claim', () => {
    expect(describeKey('d4', e)).toBe(
      '[d4] DISCUSSION, a claim and not a fact · Reddit post · r/CryptoCurrency · 2026-11-09 · I heard it was an inside job',
    );
  });
  it('says a key the run never retrieved is not to be cited', () => {
    expect(describeKey('n99', e)).toBe('[n99] NOT RETRIEVED in this run: do not cite it');
  });
  it('clips a long title to one line', () => {
    const long = newEvidence();
    long.items.set('n1', item('n1', { title: `${'word '.repeat(60)}` }));
    expect(describeKey('n1', long).length).toBeLessThan(200);
    expect(describeKey('n1', long)).not.toContain('\n');
  });
});

describe('describeSources', () => {
  it('has a header that says what a kind can support, then one line per key in the order given', () => {
    const out = describeSources(['d4', 'n12'], evidence());
    const lines = out.split('\n');
    expect(lines[0]).toMatch(/^WHAT THE KEYS IN THESE FINDINGS ARE/);
    expect(lines[0]).toContain('"What people are saying"');
    expect(lines.slice(1).map((l) => l.slice(0, 5))).toEqual(['[d4] ', '[n12]']);
  });
  it('is empty when no key is named', () => {
    expect(describeSources([], evidence())).toBe('');
  });
  it('is capped in all, and counts the keys it left out', () => {
    const e = newEvidence();
    const keys = Array.from({ length: 40 }, (_, i) => `n${i + 1}`);
    for (const k of keys) e.items.set(k, item(k, { title: `Title of ${k}` }));
    const out = describeSources(keys, e, 900);
    expect(out.length).toBeLessThanOrEqual(900);
    const listed = out.split('\n').filter((l) => /^\[n\d+\]/.test(l)).length;
    expect(listed).toBeGreaterThan(0);
    expect(listed).toBeLessThan(40);
    expect(out.split('\n').at(-1)).toBe(`(${40 - listed} more keys not listed here)`);
  });
});

describe('keysListed', () => {
  it('finds the keys of the lists a saved conversation already holds, and nothing else', () => {
    const e = evidence();
    const messages = [
      { role: 'system', content: 'ORCH' },
      { role: 'user', content: describeSources(['n12', 'd4'], e) },
      { role: 'user', content: '[n99] looks like a line but this user message is not a list' },
      { role: 'tool', content: describeSources(['w3'], e) },
      { role: 'user', content: describeSources(['t5'], e) },
    ];
    expect([...keysListed(messages)].sort()).toEqual(['d4', 'n12', 't5']);
  });
});
