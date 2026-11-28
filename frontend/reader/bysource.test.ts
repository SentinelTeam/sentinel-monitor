import { describe, expect, it } from 'vitest';
import { itemsOfSource, sourceGroup, sourceGroups } from './bySource';

const item = (source: string, importance: number, publishedAt = '2026-11-25T10:00:00.000Z') => ({
  source,
  importance,
  publishedAt,
});
const report = {
  sections: [
    {
      label: 'China',
      points: [
        { id: 'chn.1', headline: 'Export controls', items: ['a', 'b', 'c'] },
        { id: 'chn.2', headline: 'Carrier drills', items: ['d', 'e'] },
      ],
    },
    { label: 'AI', points: [{ id: 'ai.1', headline: 'A new model', items: ['f', 'g', 'h'] }] },
  ],
  items: {
    a: item('gdelt', 9),
    b: item('rss:ecns', 6),
    c: item('@Reuters', 7),
    d: item('rss:ecns', 8, '2026-11-25T08:00:00.000Z'),
    e: item('rss:ecns', 8, '2026-11-25T12:00:00.000Z'),
    f: item('r/localllama', 5),
    g: item('4chan/g', 4),
    h: item('@OpenAI', 6),
  },
};

describe('sourceGroup', () => {
  it('keeps each news feed apart and names it as the page does', () => {
    expect(sourceGroup('rss:ecns')).toEqual({ key: 'rss:ecns', label: 'ecns' });
    expect(sourceGroup('galerts')).toEqual({ key: 'galerts', label: 'Google Alerts' });
  });

  it('puts every account, subreddit and board in one group of its kind', () => {
    expect(sourceGroup('@Reuters').key).toBe('X');
    expect(sourceGroup('r/china_irl').key).toBe('Reddit');
    expect(sourceGroup('4chan/k').key).toBe('4chan');
  });
});

describe('sourceGroups', () => {
  it('counts the items of each group and lists the groups alphabetically, whatever their size', () => {
    expect(sourceGroups(report).map((g) => [g.label, g.count])).toEqual([
      ['4chan', 1],
      ['ecns', 3],
      ['gdelt', 1],
      ['Reddit', 1],
      ['X', 2],
    ]);
  });
});

describe('itemsOfSource', () => {
  it('lists the items of one feed, most important first and then newest, each with its point', () => {
    expect(itemsOfSource(report, 'rss:ecns').map((x) => [x.id, x.point.id, x.point.desk])).toEqual([
      ['e', 'chn.2', 'China'],
      ['d', 'chn.2', 'China'],
      ['b', 'chn.1', 'China'],
    ]);
  });

  it('lists the tweets of every account under X', () => {
    expect(itemsOfSource(report, 'X').map((x) => x.id)).toEqual(['c', 'h']);
  });

  it('gives nothing for a source the report does not have', () => {
    expect(itemsOfSource(report, 'rss:nowhere')).toEqual([]);
  });
});
