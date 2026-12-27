import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { GOOD_OUTLETS, isGoodOutlet } from '../lib/outlets';
import type { Search } from '../lib/brave';
import {
  findBetterSources,
  isLiveBlog,
  pointsWithoutGoodOutlet,
  renderPointJudge,
  type Judge,
} from '../steps/better-sources';
import { ReportContent } from '../steps/report-schema';

type Content = z.infer<typeof ReportContent>;
type Item = Content['items'][string];

const item = (url: string | null, importance = 8): Item => ({
  kind: 'news_article',
  source: 'gdelt',
  title: 'A title',
  url,
  publishedAt: '2026-12-27T10:00:00.000Z',
  summary: 'A summary.',
  importance,
  scopes: ['military'],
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

describe('isGoodOutlet', () => {
  it('takes a site of the list and its subdomains, whatever the case', () => {
    expect(isGoodOutlet('https://reuters.com/world/a')).toBe(true);
    expect(isGoodOutlet('https://www.reuters.com/world/a')).toBe(true);
    expect(isGoodOutlet('https://feeds.BBC.co.uk/news')).toBe(true);
  });
  it('refuses other sites, a site that only ends like one, and what is not an address', () => {
    expect(isGoodOutlet('https://ghanamma.com/reuters.com/a')).toBe(false);
    expect(isGoodOutlet('https://notreuters.com/a')).toBe(false);
    expect(isGoodOutlet('https://reuters.com.example.org/a')).toBe(false);
    expect(isGoodOutlet('not an address')).toBe(false);
    expect(isGoodOutlet(null)).toBe(false);
  });
  it('has every site written once, in lower case, without www. or an address around it', () => {
    expect(new Set(GOOD_OUTLETS).size).toBe(GOOD_OUTLETS.length);
    for (const site of GOOD_OUTLETS) expect(site).toMatch(/^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/);
  });
});

describe('pointsWithoutGoodOutlet', () => {
  it('keeps the points that list no good outlet', () => {
    const c = content(
      {
        a: item('https://ghanamma.com/x'),
        b: item('https://www.reuters.com/y'),
        c: item('https://thestar.com.my/z'),
        d: item(null),
      },
      [['a', 'b'], ['c'], ['a', 'd']],
    );
    expect(pointsWithoutGoodOutlet(c).map((p) => p.id)).toEqual(['military.1', 'military.2']);
  });
  it('leaves out the points rated under the least importance', () => {
    const c = content({ a: item('https://a.example/1', 6), b: item('https://b.example/2', 7) }, [
      ['a'],
      ['b'],
      ['a', 'b'],
    ]);
    expect(pointsWithoutGoodOutlet(c).map((p) => p.id)).toEqual(['military.1', 'military.2']);
    expect(pointsWithoutGoodOutlet(c, 6).map((p) => p.id)).toEqual(['military.0', 'military.1', 'military.2']);
  });
  it('looks only at the three sources a point lists: a good outlet further down does not count', () => {
    const c = content(
      {
        a: item('https://a.example/1', 9),
        b: item('https://b.example/2', 9),
        c: item('https://c.example/3', 9),
        d: item('https://www.reuters.com/y', 5),
      },
      [['a', 'b', 'c', 'd']],
    );
    expect(pointsWithoutGoodOutlet(c).map((p) => p.id)).toEqual(['military.0']);
  });
});

// A whole report, as the step returns one checked against the schema. One point per list of item ids.
const report = (items: Record<string, Item>, pointItems: string[][]): Content =>
  ReportContent.parse({
    version: 1,
    date: '2026-12-27',
    window: { start: '2026-12-26T06:00:00.000Z', end: '2026-12-27T06:00:00.000Z' },
    generatedAt: '2026-12-27T07:00:00.000Z',
    summary: '',
    top: [],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        points: pointItems.map((ids, n) => ({
          id: `military.${n}`,
          headline: `Headline ${n}`,
          text: `Text ${n}`,
          items: ids,
        })),
      },
    ],
    items,
    counts: { items: Object.keys(items).length, points: pointItems.length, sections: 1 },
  });

const hits = [
  { title: 'A repost', url: 'https://ghanamma.com/r', description: 'copied' },
  { title: 'Reuters on it', url: 'https://www.reuters.com/world/a?utm_source=x', description: 'What happened.' },
  { title: 'AP on it', url: 'https://apnews.com/article/b', description: 'More.' },
  { title: 'BBC live', url: 'https://www.bbc.com/news/live/c1', description: 'As it happens.' },
];

describe('findBetterSources', () => {
  const weak = {
    a: item('https://ghanamma.com/x'),
    b: item('https://www.bbc.com/y'),
    c: item('https://c.example/z', 6),
  };

  it('searches the headline of each point without a good outlet, over the past week, and adds the article the judge picks', async () => {
    const asked: unknown[] = [];
    const judged: string[][] = [];
    const search: Search = async (...args) => (asked.push(args), hits);
    const judge: Judge = async (point, date, results) => {
      judged.push([point.id, date, ...results.map((r) => r.url)]);
      return { choice: 2, costUsd: 0.004 };
    };
    const out = await findBetterSources(report(weak, [['a'], ['b'], ['c']]), { search, judge });
    // Only the first point: the second lists the BBC, the third is rated 6.
    expect(asked).toEqual([['Headline 0', 10, { freshness: 'pw' }]]);
    // The judge sees the results from good outlets only, and no live blog.
    expect(judged).toEqual([['military.0', '2026-12-27', hits[1]!.url, hits[2]!.url]]);
    const [first, second, third] = out.content.sections[0]!.points;
    expect(first!.betterSource).toEqual({ title: 'AP on it', url: 'https://apnews.com/article/b', site: 'apnews.com' });
    expect(first!.items).toEqual(['a']); // the point keeps its own sources
    expect(second!.betterSource).toBeUndefined();
    expect(third!.betterSource).toBeUndefined();
    expect(out).toMatchObject({ searched: 1, judged: 1, found: 1 });
    expect(out.costUsd).toBeCloseTo(0.009);
  });

  it('strips the tracking of the address it stores', async () => {
    const out = await findBetterSources(report(weak, [['a']]), {
      search: async () => hits,
      judge: async () => ({ choice: 1, costUsd: 0 }),
    });
    expect(out.content.sections[0]!.points[0]!.betterSource).toEqual({
      title: 'Reuters on it',
      url: 'https://www.reuters.com/world/a',
      site: 'reuters.com',
    });
  });

  it('does not ask the judge when no result is from a good outlet, and adds nothing when the judge picks none', async () => {
    let calls = 0;
    const judge: Judge = async () => (calls++, { choice: 0, costUsd: 0.004 });
    const none = await findBetterSources(report(weak, [['a']]), { search: async () => [hits[0]!], judge });
    expect(calls).toBe(0);
    expect(none).toMatchObject({ searched: 1, judged: 0, found: 0 });
    const zero = await findBetterSources(report(weak, [['a']]), { search: async () => hits, judge });
    expect(calls).toBe(1);
    expect(zero).toMatchObject({ searched: 1, judged: 1, found: 0 });
    expect(zero.content.sections[0]!.points[0]!.betterSource).toBeUndefined();
  });

  it('leaves a point as it is when its search or its judge fails, and goes on with the others', async () => {
    const said: string[] = [];
    const out = await findBetterSources(report(weak, [['a'], ['a']]), {
      search: async (query) => {
        if (query === 'Headline 0') throw new Error('Brave 429');
        return hits;
      },
      judge: async () => ({ choice: 1, costUsd: 0 }),
      log: (m) => said.push(m),
    });
    expect(out.content.sections[0]!.points.map((p) => p.betterSource?.site)).toEqual([undefined, 'reuters.com']);
    expect(said.join()).toContain('military.0');
  });

  it('does nothing without a key', async () => {
    const before = process.env.BRAVE_KEY;
    delete process.env.BRAVE_KEY;
    const c = report(weak, [['a']]);
    expect(await findBetterSources(c)).toEqual({ content: c, searched: 0, judged: 0, found: 0, costUsd: 0 });
    if (before !== undefined) process.env.BRAVE_KEY = before;
  });
});

describe('renderPointJudge', () => {
  it('shows the point and the results, each with its site', () => {
    expect(renderPointJudge({ headline: 'H', text: 'T' }, '2026-12-27', hits.slice(1, 3))).toBe(
      [
        'POINT (report of 2026-12-27)',
        'HEADLINE: H',
        'TEXT: T',
        '',
        'RESULTS',
        '1. [reuters.com] Reuters on it\n   What happened.',
        '2. [apnews.com] AP on it\n   More.',
      ].join('\n'),
    );
  });
});

describe('isLiveBlog', () => {
  it('knows a live blog by its address', () => {
    for (const url of [
      'https://www.timesofisrael.com/liveblog_entry/liberman-asks-ag',
      'https://www.bbc.com/news/live/c1234',
      'https://www.theguardian.com/world/live/2026/dec/27/ukraine-live',
      'https://www.aljazeera.com/news/liveblog/2026/12/27/x',
      'https://edition.cnn.com/world/live-news/cuba-12-27',
    ])
      expect(isLiveBlog(url), url).toBe(true);
  });
  it('leaves an article alone, also one with "live" in its name', () => {
    for (const url of [
      'https://www.reuters.com/world/live-fire-drills-near-taiwan-2026-12-27/',
      'https://www.bbc.com/news/articles/cm700e9dg8xwo',
      'https://apnews.com/article/lives-lost-b',
      'not an address',
    ])
      expect(isLiveBlog(url), url).toBe(false);
  });
});
