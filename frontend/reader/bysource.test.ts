import { describe, expect, it } from 'vitest';
import { byDesk, itemsOfSource, leftOut, leftOutOfSource, sourceGroup, sourceGroups, weeklyBySource } from './bySource';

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

  it('counts apart the items kept that day and left out of the report, and lists a source that has only those', () => {
    const left = [{ source: 'rss:ecns' }, { source: 'wikinews' }, { source: 'wikinews' }, { source: '@FT' }];
    expect(sourceGroups(report, left).map((g) => [g.label, g.count, g.left])).toEqual([
      ['4chan', 1, 0],
      ['ecns', 3, 1],
      ['gdelt', 1, 0],
      ['Reddit', 1, 0],
      ['wikinews', 0, 2],
      ['X', 2, 1],
    ]);
  });
});

describe('leftOut', () => {
  const kept = [
    { id: 'a', source: 'gdelt' },
    { id: 'x', source: 'wikinews' },
    { id: 'y', source: '@FT' },
    { id: 'z', source: 'wikinews' },
  ];

  it('drops a kept item that the report has after all', () => {
    expect(leftOut(report, kept).map((k) => k.id)).toEqual(['x', 'y', 'z']);
  });

  it('gives those of one source in the order they came', () => {
    expect(leftOutOfSource(leftOut(report, kept), 'wikinews').map((k) => k.id)).toEqual(['x', 'z']);
    expect(leftOutOfSource(leftOut(report, kept), 'X').map((k) => k.id)).toEqual(['y']);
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

describe('weeklyBySource', () => {
  const wk = (key: string, source: string, importance: number, publishedAt = '2026-11-25T10:00:00.000Z') => ({
    key,
    source,
    importance,
    publishedAt,
  });
  const weekly = {
    sections: [
      {
        label: 'China',
        storylines: [
          {
            id: 'chn.1',
            headline: 'Export controls',
            points: [
              { digestId: 10, pointId: 'a.1' },
              { digestId: 11, pointId: 'a.2' },
            ],
          },
          { id: 'chn.2', headline: 'Carrier drills', points: [{ digestId: 11, pointId: 'b.1' }] },
        ],
      },
      {
        label: 'AI',
        storylines: [{ id: 'ai.1', headline: 'A new model', points: [{ digestId: 12, pointId: 'gone' }] }],
      },
    ],
    points: {
      '10/a.1': { items: [wk('10/n1', 'gdelt', 9), wk('10/n2', 'rss:ecns', 6)] },
      '11/a.2': { items: [wk('11/t1', '@Reuters', 7), wk('11/n3', 'rss:ecns', 8, '2026-11-26T08:00:00.000Z')] },
      '11/b.1': {
        items: [
          wk('11/n3', 'rss:ecns', 8),
          wk('11/n4', 'rss:ecns', 8, '2026-11-26T12:00:00.000Z'),
          wk('11/t2', '@FT', 5),
        ],
      },
    },
  };

  it('counts the items of the week by source, alphabetically', () => {
    expect(weeklyBySource(weekly).groups.map((g) => [g.label, g.count, g.left])).toEqual([
      ['ecns', 3, 0],
      ['gdelt', 1, 0],
      ['X', 2, 0],
    ]);
  });

  it('lists a source’s items most important first and then newest, each with its storyline, and an item of two storylines once', () => {
    expect(weeklyBySource(weekly).lists['rss:ecns']!.map((x) => [x.id, x.point.id, x.point.desk])).toEqual([
      ['11/n4', 'chn.2', 'China'],
      ['11/n3', 'chn.1', 'China'],
      ['10/n2', 'chn.1', 'China'],
    ]);
  });

  it('skips a daily point the weekly no longer knows', () => {
    expect(Object.keys(weeklyBySource(weekly).lists).sort()).toEqual(['X', 'gdelt', 'rss:ecns']);
  });
});

describe('byDesk', () => {
  const row = (id: string, desk: string) => ({ id, point: { desk } });
  const rows = [row('a', 'China'), row('b', 'Military'), row('c', 'China'), row('d', 'Elsewhere'), row('e', 'AI')];

  it('puts the items under their desks, the desks in the page’s order and the items in the order they came', () => {
    expect(byDesk(rows, ['Military', 'AI', 'China']).map((d) => [d.desk, d.rows.map((r) => r.id)])).toEqual([
      ['Military', ['b']],
      ['AI', ['e']],
      ['China', ['a', 'c']],
      ['Elsewhere', ['d']], // a desk the page does not name: last
    ]);
  });

  it('has no desk without items', () => {
    expect(byDesk([row('a', 'China')], ['Military', 'China']).map((d) => d.desk)).toEqual(['China']);
  });
});
