import { describe, expect, it } from 'vitest';
import type { Digest, WeeklyDigest } from '../../api/contract';
import { markdownFileName, pointMarkdown, storylineMarkdown } from './markdown';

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

  it('writes the headline, the desk, the text, then the sources, most important first', () => {
    expect(pointMarkdown(point, items, 'Iran')).toBe(
      [
        '### A headline',
        '',
        '*Iran*',
        '',
        'The text.',
        '',
        'Sources:',
        '- [A thread about it](https://reddit.com/x) (r/worldnews, Reddit post, 7 Oct 01:05 UTC) · [discussion](https://reddit.com/x/d)',
        '- Said something (@acct, tweet, 7 Oct 01:05 UTC)',
        '- [Title A](https://bbc.com/a) (bbc, news, 7 Oct 01:05 UTC)',
        '',
      ].join('\n'),
    );
  });

  it('skips a source that is not in the report, and writes no Sources line when none are left', () => {
    expect(pointMarkdown({ ...point, items: ['gone'] }, items, 'Iran')).toBe('### A headline\n\n*Iran*\n\nThe text.\n');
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
      items: [src({ key: '1/2', kind: 'tweet', source: '@acct', title: 'A tweet', url: null })],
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

  it('writes the facts, the text, and the sources under the daily point they come from', () => {
    expect(storylineMarkdown(line, points, 'Iran')).toBe(
      [
        '### A storyline',
        '',
        '*Iran · severity 8 · 6 Oct · 8 Oct · Iran*',
        '',
        'What happened.',
        '',
        'Sources:',
        '',
        '**Day one** (6 Oct)',
        '',
        '- [Title A](https://bbc.com/a) (bbc, news, 7 Oct 01:05 UTC)',
        '',
        '**Day three** (8 Oct)',
        '',
        '- A tweet (@acct, tweet, 7 Oct 01:05 UTC)',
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
