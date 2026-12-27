import { describe, expect, it } from 'vitest';
import type { Digest, WeeklyDigest } from '../../api/schemas';
import { markdownFileName, pointMarkdown, storylineBetterSource, storylineMarkdown, topSources } from './markdown';

type Report = Digest['report'];
type Point = Report['sections'][number]['points'][number];
type Item = Report['items'][string];

const item = (over: Partial<Item>): Item =>
  ({
    kind: 'news_article',
    source: 'rss:bbc',
    title: 'Title A',
    url: 'https://bbc.com/a',
    discussionUrl: null,
    publishedAt: '2026-10-07T01:05:00.000Z',
    importance: 7,
    summary: 'What it says',
    reason: null,
    scopes: [],
    ...over,
  }) as Item;

const point = { id: 'p1', headline: 'A headline', text: 'The text.', items: ['a', 'b', 'c'] } as Point;

describe('pointMarkdown', () => {
  const items: Report['items'] = {
    a: item({ importance: 5 }),
    b: item({
      kind: 'reddit_post',
      source: 'r/worldnews',
      title: 'A  thread\nabout it',
      url: 'https://reddit.com/x',
      discussionUrl: 'https://reddit.com/x/d',
      importance: 9,
    }),
    c: item({ kind: 'tweet', source: '@acct', title: '', url: null, summary: 'Said something', importance: 6 }),
  };

  it('plain, the default: the headline, the text as a quote, then the sources as a list, each with its bare address', () => {
    const expected = [
      'A headline',
      '',
      '> The text.',
      '',
      'Sources:',
      '- A thread about it (r/worldnews, Reddit post, 7 Oct 01:05 UTC) https://reddit.com/x discussion: https://reddit.com/x/d',
      '- Said something (@acct, tweet, 7 Oct 01:05 UTC)',
      '- Title A (bbc, news, 7 Oct 01:05 UTC) https://bbc.com/a',
      '',
    ].join('\n');
    expect(pointMarkdown(point, items)).toBe(expected);
    expect(pointMarkdown(point, items, 'plain')).toBe(expected);
  });

  it('markdown: the same content with a heading and links, no facts line', () => {
    expect(pointMarkdown(point, items, 'markdown')).toBe(
      [
        '### A headline',
        '',
        '> The text.',
        '',
        'Sources:',
        '- [A thread about it](https://reddit.com/x) (r/worldnews, Reddit post, 7 Oct 01:05 UTC) · [discussion](https://reddit.com/x/d)',
        '- Said something (@acct, tweet, 7 Oct 01:05 UTC)',
        '- [Title A](https://bbc.com/a) (bbc, news, 7 Oct 01:05 UTC)',
        '',
      ].join('\n'),
    );
  });

  it('marks an address found by a web search, so the person editing checks it', () => {
    const found: Report['items'] = {
      a: item({
        kind: 'tweet',
        source: '@Reuters',
        title: 'Missiles hit Aden',
        url: 'https://www.reuters.com/world/aden/',
        discussionUrl: 'https://x.com/Reuters/status/9',
        urlFoundBy: 'search',
      }),
    };
    const one = { ...point, items: ['a'] } as Point;
    expect(pointMarkdown(one, found)).toBe(
      [
        'A headline',
        '',
        '> The text.',
        '',
        'Sources:',
        '- Missiles hit Aden (@Reuters, tweet, 7 Oct 01:05 UTC) https://www.reuters.com/world/aden/ (found by search, check it) discussion: https://x.com/Reuters/status/9',
        '',
      ].join('\n'),
    );
    expect(pointMarkdown(one, found, 'markdown')).toContain(
      '- [Missiles hit Aden](https://www.reuters.com/world/aden/) (@Reuters, tweet, 7 Oct 01:05 UTC) · found by search, check it · [discussion](https://x.com/Reuters/status/9)',
    );
  });

  it('lists only the three best sources, in either format', () => {
    const many: Report['items'] = Object.fromEntries(
      [4, 9, 6, 8, 5].map((importance, n) => [
        `i${n}`,
        item({ importance, title: `T${importance}`, url: `https://x/${importance}` }),
      ]),
    );
    const five = { ...point, items: Object.keys(many) } as Point;
    const plain = pointMarkdown(five, many);
    expect(plain.match(/https:\/\/x\/\d$/gm)).toEqual(['https://x/9', 'https://x/8', 'https://x/6']);
    expect(pointMarkdown(five, many, 'markdown').match(/^- /gm)).toHaveLength(3);
  });

  it('skips a source that is not in the report, and lists none when none are left', () => {
    const gone = { ...point, items: ['gone'] };
    expect(pointMarkdown(gone, items)).toBe('A headline\n\n> The text.\n');
    expect(pointMarkdown(gone, items, 'markdown')).toBe('### A headline\n\n> The text.\n');
  });

  it('quotes every line of a text of more than one paragraph', () => {
    const two = { ...point, items: [], text: 'One.\n\nTwo.' } as Point;
    expect(pointMarkdown(two, items)).toBe('A headline\n\n> One.\n>\n> Two.\n');
  });
});

describe('topSources', () => {
  const s = (importance: number, publishedAt: string, id: string) => ({ importance, publishedAt, id });
  it('puts the most important first and the newest first among equals, and cuts at the limit', () => {
    const list = [
      s(7, '2026-10-07T01:00:00Z', 'old7'),
      s(9, '2026-10-06T01:00:00Z', 'nine'),
      s(7, '2026-10-07T09:00:00Z', 'new7'),
      s(3, '2026-10-08T01:00:00Z', 'three'),
    ];
    expect(topSources(list).map((x) => x.id)).toEqual(['nine', 'new7', 'old7']);
    expect(topSources(list, 1).map((x) => x.id)).toEqual(['nine']);
  });
  it('lists an address once, the best source of it, and fills the place with the next one', () => {
    const u = (importance: number, url: string | null, id: string) => ({
      ...s(importance, '2026-10-07T01:00:00Z', id),
      url,
    });
    const list = [
      u(8, 'https://g.test/a', 'first'),
      u(9, 'https://g.test/a', 'best'),
      u(5, 'https://other.test/b', 'next'),
      u(4, null, 'x'),
      u(3, null, 'y'),
    ];
    expect(topSources(list).map((x) => x.id)).toEqual(['best', 'next', 'x']);
  });
  it('does not change the list it is given', () => {
    const list = [s(1, '2026-10-07T01:00:00Z', 'a'), s(9, '2026-10-07T01:00:00Z', 'b')];
    topSources(list);
    expect(list.map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('storylineMarkdown', () => {
  const src = (over: object) => ({
    key: '1/1',
    kind: 'news_article',
    source: 'rss:bbc',
    title: 'Title A',
    url: 'https://bbc.com/a',
    discussionUrl: null,
    publishedAt: '2026-10-07T01:05:00.000Z',
    importance: 7,
    ...over,
  });
  const points = {
    '1/p1': { date: '2026-10-06', headline: 'Day one', sources: { news: 1, tweets: 0, reddit: 0 }, items: [src({})] },
    '1/p2': { date: '2026-10-07', headline: 'Day two', sources: { news: 0, tweets: 1, reddit: 0 }, items: [] },
    '1/p3': {
      date: '2026-10-08',
      headline: 'Day three',
      sources: { news: 0, tweets: 1, reddit: 0 },
      items: [
        src({ key: '1/2', kind: 'tweet', source: '@acct', title: 'A tweet', url: null, importance: 9 }),
        src({ key: '1/1' }), // the same item as in day one
      ],
    },
  } as unknown as WeeklyDigest['points'];
  const line = {
    id: 'l1',
    headline: 'A storyline',
    text: 'What happened.',
    severity: 8,
    dates: ['2026-10-06', '2026-10-08'],
    regions: ['Iran'],
    points: [
      { digestId: 1, pointId: 'p1' },
      { digestId: 1, pointId: 'p2' },
      { digestId: 1, pointId: 'p3' },
      { digestId: 1, pointId: 'gone' },
    ],
  } as unknown as Parameters<typeof storylineMarkdown>[0];

  it('plain: the best sources of the whole storyline, an item behind two days once, and no severity, dates or regions', () => {
    expect(storylineMarkdown(line, points)).toBe(
      [
        'A storyline',
        '',
        '> What happened.',
        '',
        'Sources:',
        '- A tweet (@acct, tweet, 7 Oct 01:05 UTC)',
        '- Title A (bbc, news, 7 Oct 01:05 UTC) https://bbc.com/a',
        '',
      ].join('\n'),
    );
  });

  it('markdown: the same, without the facts line and without the grouping by day', () => {
    expect(storylineMarkdown(line, points, 'markdown')).toBe(
      [
        '### A storyline',
        '',
        '> What happened.',
        '',
        'Sources:',
        '- A tweet (@acct, tweet, 7 Oct 01:05 UTC)',
        '- [Title A](https://bbc.com/a) (bbc, news, 7 Oct 01:05 UTC)',
        '',
      ].join('\n'),
    );
  });
});

describe('markdownFileName', () => {
  it('makes a short file name from a headline', () => {
    expect(markdownFileName("Iran's talks stall, again!")).toBe('irans-talks-stall-again.md');
    expect(markdownFileName('x'.repeat(100) + ' end')).toBe(`${'x'.repeat(60)}.md`);
    expect(markdownFileName('???')).toBe('digest.md');
  });
});

describe('the better source of a point', () => {
  const better = { title: 'Reuters  on it', url: 'https://www.reuters.com/a', site: 'reuters.com' };
  const items: Report['items'] = {
    a: item({ importance: 9, title: 'Nine', url: 'https://a.example/9' }),
    b: item({ importance: 8, title: 'Eight', url: 'https://a.example/8' }),
    c: item({ importance: 7, title: 'Seven', url: 'https://a.example/7' }),
  };
  const withBetter = { ...point, betterSource: better } as Point;

  it('is the first source of the copy, said to be found by search, and the list stays three long', () => {
    expect(pointMarkdown(withBetter, items, 'plain').split('\n').slice(4)).toEqual([
      'Sources:',
      '- Reuters on it (reuters.com) https://www.reuters.com/a (found by search, check it)',
      '- Nine (bbc, news, 7 Oct 01:05 UTC) https://a.example/9',
      '- Eight (bbc, news, 7 Oct 01:05 UTC) https://a.example/8',
      '',
    ]);
    expect(pointMarkdown(withBetter, items, 'markdown').split('\n')[5]).toBe(
      '- [Reuters on it](https://www.reuters.com/a) (reuters.com) · found by search, check it',
    );
  });

  it('is not listed a second time when one of the point’s own sources has the same address', () => {
    const same = { ...items, a: item({ importance: 9, title: 'Nine', url: better.url }) };
    const lines = pointMarkdown(withBetter, same, 'plain').split('\n');
    expect(lines.filter((l) => l.includes(better.url))).toHaveLength(1);
    expect(lines.at(-2)).toContain('Seven');
  });

  it('of a storyline is that of its newest daily point that has one, and leads its copy', () => {
    const older = { title: 'Older', url: 'https://apnews.com/o', site: 'apnews.com' };
    const points = {
      '1/p1': { date: '2026-10-06', headline: 'One', betterSource: older, items: [] },
      '1/p2': { date: '2026-10-08', headline: 'Two', betterSource: better, items: [] },
      '1/p3': { date: '2026-10-09', headline: 'Three', items: [] },
    } as unknown as WeeklyDigest['points'];
    const line = {
      id: 'l1',
      headline: 'A storyline',
      text: 'What happened.',
      dates: ['2026-10-06'],
      points: ['p1', 'p2', 'p3', 'gone'].map((pointId) => ({ digestId: 1, pointId })),
    } as unknown as Parameters<typeof storylineMarkdown>[0];
    expect(storylineBetterSource(line, points)).toEqual(better);
    expect(storylineMarkdown(line, points, 'plain').split('\n')[5]).toContain('https://www.reuters.com/a');
    expect(storylineBetterSource({ ...line, points: [{ digestId: 1, pointId: 'p3' }] }, points)).toBeUndefined();
  });
});
