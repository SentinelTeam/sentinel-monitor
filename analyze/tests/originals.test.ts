import { describe, expect, it } from 'vitest';
import { candidateIds, listedIds, namesSource, queryOf, renderJudge } from '../steps/originals';
import type { ReportContent } from '../steps/report-schema';
import type { z } from 'zod';

type Content = z.infer<typeof ReportContent>;
type Item = Content['items'][string];

const item = (over: Partial<Item> = {}): Item => ({
  kind: 'tweet',
  source: '@acct',
  title: null,
  url: 'https://x.com/acct/status/1',
  publishedAt: '2026-10-16T10:00:00.000Z',
  summary: 'Reuters reported that missiles hit Aden airport. A second sentence.',
  importance: 8,
  scopes: ['military'],
  ...over,
});
const content = (items: Record<string, Item>, pointItems: string[][]): Content =>
  ({
    sections: [
      {
        desk: 'military',
        label: 'Military',
        points: pointItems.map((ids, n) => ({ id: `military.${n}`, items: ids })),
      },
    ],
    items,
  }) as unknown as Content;

describe('queryOf', () => {
  it('is the first sentence of the summary', () => {
    expect(
      queryOf(
        item({ summary: 'Reuters reported that missiles hit Aden airport on Friday morning, closing it. Two more.' }),
      ),
    ).toBe('Reuters reported that missiles hit Aden airport on Friday morning, closing it.');
  });
  it('takes more sentences when the first is short ("The U.S. said")', () => {
    expect(
      queryOf(item({ summary: 'The U.S. said. Missiles hit the airport at Aden and the port. Nothing else.' })),
    ).toBe('The U.S. said. Missiles hit the airport at Aden and the port.');
  });
  it('is cut at a word, falls back to the title, and is empty with neither', () => {
    const long = `${'word '.repeat(80)}end.`;
    const q = queryOf(item({ summary: long }));
    expect(q.length).toBeLessThanOrEqual(200);
    expect(q.endsWith('word')).toBe(true);
    expect(queryOf(item({ summary: '', title: 'A title' }))).toBe('A title');
    expect(queryOf(item({ summary: '', title: null }))).toBe('');
  });
});

describe('listedIds', () => {
  it('lists the three best by importance, then newest, an address once', () => {
    const items = {
      a: item({ importance: 5, url: 'https://a.test/1' }),
      b: item({ importance: 9, url: 'https://a.test/2' }),
      c: item({ importance: 9, url: 'https://a.test/2' }), // the same address as b
      d: item({ importance: 7, url: 'https://a.test/3', publishedAt: '2026-10-16T12:00:00.000Z' }),
      e: item({ importance: 7, url: 'https://a.test/4', publishedAt: '2026-10-16T08:00:00.000Z' }),
    };
    expect(listedIds({ items: ['a', 'b', 'c', 'd', 'e'] }, items)).toEqual(['b', 'd', 'e']);
  });
  it('skips ids that are not in the report', () => {
    expect(listedIds({ items: ['gone', 'a'] }, { a: item() })).toEqual(['a']);
  });
});

describe('candidateIds, attribution', () => {
  it('leaves out an item whose summary names no source', () => {
    const items = {
      cited: item({ importance: 9 }),
      bare: item({ importance: 8, summary: 'A drone struck a vehicle near the Shaybah oil field on October 21.' }),
    };
    expect(candidateIds(content(items, [['cited', 'bare']]))).toEqual(['cited']);
  });
});

describe('candidateIds', () => {
  it('takes the listed sources that cite articles but have no link outside Reddit or Twitter', () => {
    const items = {
      tweet: item({ importance: 9 }), // no outside link: a candidate
      linked: item({ importance: 8, url: 'https://www.reuters.com/a' }), // has one
      comment: item({ importance: 7, kind: 'reddit_comment', url: 'https://www.reddit.com/r/x/comments/1/' }),
      news: item({ importance: 6, kind: 'news_article', url: null }), // not a kind that cites articles
      low: item({ importance: 2 }), // not among the top three
    };
    expect(candidateIds(content(items, [['tweet', 'linked', 'comment', 'news', 'low']]))).toEqual(['tweet', 'comment']);
  });
  it('lists an item once when two points have it, and stops at the maximum', () => {
    const items = {
      a: item({ url: 'https://x.com/acct/status/1' }),
      b: item({ importance: 7, url: 'https://x.com/acct/status/2' }),
      c: item({ importance: 6, url: 'https://x.com/acct/status/3' }),
    };
    expect(candidateIds(content(items, [['a'], ['a', 'b'], ['c']]))).toEqual(['a', 'b', 'c']);
    expect(candidateIds(content(items, [['a'], ['a', 'b'], ['c']]), 2)).toEqual(['a', 'b']);
  });
});

describe('namesSource', () => {
  it('is true when the summary attributes its news to a source', () => {
    for (const s of [
      'Reuters reported that missiles hit Aden.',
      'A Reddit commenter cited CBS News on the trip.',
      'Taiwan Monitor, citing Naval News, said the coast guard is buying vessels.',
      'According to the ministry, three were killed.',
      'The Guardian said it had seen 80 documents.',
      'The USDA announced it in a press release.',
    ])
      expect(namesSource(s), s).toBe(true);
  });
  it('is false for a statement of what happened with no source', () => {
    for (const s of [
      'Ukraine’s 71st Air Assault Brigade said its troops used a ground robot.',
      'Trump said he is open to meeting Putin.',
      'A drone struck a vehicle near the Shaybah field.',
    ])
      expect(namesSource(s), s).toBe(false);
  });
});

describe('renderJudge', () => {
  it('shows the item and the numbered results with their site', () => {
    const out = renderJudge(item(), [
      { title: 'Missiles hit Aden', url: 'https://www.reuters.com/world/a', description: 'Two missiles struck.' },
      { title: 'Other', url: 'https://b.test/x', description: '' },
    ]);
    expect(out).toContain('ITEM (tweet · @acct · 2026-10-16)');
    expect(out).toContain('SUMMARY: Reuters reported that missiles hit Aden airport.');
    expect(out).toContain('1. [reuters.com] Missiles hit Aden\n   Two missiles struck.');
    expect(out).toContain('2. [b.test] Other');
  });
});
