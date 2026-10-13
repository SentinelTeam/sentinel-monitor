import { describe, expect, it } from 'vitest';
import type { Digest } from '../../api/contract';
import { pointMarkdown } from './markdown';

type Report = Digest['report'];
type Point = Report['sections'][number]['points'][number];
type Item = Report['items'][string];

const item = (over: Partial<Item>): Item => ({
  kind: 'news_article', source: 'rss:bbc', title: 'Title A', url: 'https://bbc.com/a', discussionUrl: null,
  publishedAt: '2026-10-07T01:05:00.000Z', importance: 7, summary: 'What it says', reason: null, scopes: [], ...over,
} as Item);

const point = { id: 'p1', headline: 'A headline', text: 'The text.', items: ['a', 'b', 'c'] } as Point;

describe('pointMarkdown', () => {
  const items: Report['items'] = {
    a: item({ importance: 5 }),
    b: item({ kind: 'reddit_post', source: 'r/worldnews', title: 'A  thread\nabout it', url: 'https://reddit.com/x', discussionUrl: 'https://reddit.com/x/d', importance: 9 }),
    c: item({ kind: 'tweet', source: '@acct', title: '', url: null, summary: 'Said something', importance: 6 }),
  };

  it('writes the headline, the desk, the text, then the sources, most important first', () => {
    expect(pointMarkdown(point, items, 'Iran')).toBe([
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
    ].join('\n'));
  });

  it('skips a source that is not in the report, and writes no Sources line when none are left', () => {
    expect(pointMarkdown({ ...point, items: ['gone'] }, items, 'Iran')).toBe('### A headline\n\n*Iran*\n\nThe text.\n');
  });
});
