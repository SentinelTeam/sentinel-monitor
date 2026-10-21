import { describe, expect, it } from 'vitest';
import type { StoryItem } from './contract';
import { buildReport, dayOf, latestCutoffDate, storyDetail, windowFor } from './reports';
import type { Source, StoryRow, WeakRow } from './source';
import { tag } from './tags';

const T = '2026-10-05T01:00:00.000Z';

function row(id: number, tags: [string, number][], o: Partial<StoryRow> = {}): StoryRow {
  return {
    id,
    title: `story ${id}`,
    summary: null,
    tags: tags.map(([t, relevance]) => ({ ...tag(t), relevance })),
    firstSeen: T,
    lastSeen: T,
    newsSources: 1,
    socialSources: 1,
    evidence: 2,
    evidencePerDay: [2],
    concentration: null,
    ...o,
  };
}

function source(stories: StoryRow[], weak: WeakRow[] = []): Source {
  return {
    name: 'test',
    latestDate: async () => '2026-10-05',
    stories: async () => stories,
    weak: async () => weak,
    outside: async () => [],
    story: async () => null,
  };
}

const daily = windowFor('daily', '2026-10-05');

describe('periods', () => {
  it('a daily period is the 24 hours that end at 06:00 UTC on its date', () => {
    expect(daily.start.toISOString()).toBe('2026-10-04T06:00:00.000Z');
    expect(daily.end.toISOString()).toBe('2026-10-05T06:00:00.000Z');
    expect(daily.days).toEqual(['2026-10-05']);
  });

  it('a weekly period has seven days, each named after the date it ends on', () => {
    const w = windowFor('weekly', '2026-10-05');
    expect(w.start.toISOString()).toBe('2026-09-28T06:00:00.000Z');
    expect(w.days).toEqual([
      '2026-09-29',
      '2026-09-30',
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
      '2026-10-04',
      '2026-10-05',
    ]);
  });

  it('a moment belongs to the day whose 06:00 cutoff closes it', () => {
    expect(dayOf('2026-10-04T05:59:00Z')).toBe('2026-10-04');
    expect(dayOf('2026-10-04T06:00:00Z')).toBe('2026-10-05');
  });

  it('the latest period is yesterday until 06:00 UTC, today after', () => {
    expect(latestCutoffDate(new Date('2026-10-05T05:00:00Z'))).toBe('2026-10-04');
    expect(latestCutoffDate(new Date('2026-10-05T07:00:00Z'))).toBe('2026-10-05');
  });
});

describe('ranking and sections', () => {
  it('ranks by top relevance, then sources, then new evidence; files each story under its top tag', async () => {
    const r = await buildReport(
      source([
        row(1, [['military', 8]]),
        row(2, [
          ['country:IRN', 9],
          ['military', 9],
        ]),
        row(3, [['military', 8]], { newsSources: 3 }),
        row(4, [['military', 8]], { evidencePerDay: [5] }),
      ]),
      daily,
      null,
      false,
    );
    expect(r.sections.map((s) => [s.key, s.stories.map((x) => [x.id, x.rank])])).toEqual([
      ['country:IRN', [[2, 1]]], // tie at 9: the tag listed first wins
      [
        'military',
        [
          [3, 2],
          [4, 3],
          [1, 4],
        ],
      ],
    ]);
  });

  it('with a tag filter: ranks by that tag, files under the next tag, folds low relevance last', async () => {
    const r = await buildReport(
      source([
        row(1, [
          ['ai', 9],
          ['military', 8],
        ]),
        row(2, [['ai', 8]]),
        row(3, [
          ['military', 9],
          ['ai', 5],
        ]),
        row(4, [['finance', 9]]),
      ]),
      daily,
      'ai',
      false,
    );
    expect(r.tag).toEqual({ id: 'ai', label: 'AI' });
    expect(r.sections.map((s) => [s.kind, s.label, s.stories.map((x) => x.id)])).toEqual([
      ['tag', 'Military', [1]],
      ['no-other-tag', 'No second tag', [2]],
      ['low-relevance', 'AI relevance below 7', [3]],
    ]);
    expect(r.counts.stories).toBe(3);
  });

  it('weekly lists stories active on 2+ days and counts the rest in their section', async () => {
    const week = windowFor('weekly', '2026-10-05');
    const r = await buildReport(
      source([
        row(1, [['military', 8]], { evidencePerDay: [0, 0, 1, 0, 0, 2, 1] }),
        row(2, [['military', 9]], { evidencePerDay: [0, 0, 0, 0, 0, 0, 4] }),
      ]),
      week,
      null,
      false,
    );
    const [military] = r.sections;
    expect(military?.stories.map((s) => [s.id, s.rank, s.newEvidence])).toEqual([[1, 1, 1]]);
    expect(military?.oneDayOnly).toBe(1);
    expect(r.counts.stories).toBe(2);
  });

  it('adds single-source stories to their section only when asked', async () => {
    const weak: WeakRow = {
      id: 9,
      title: 'w',
      source: 'r/x',
      sourceType: 'social',
      lastSeen: T,
      tags: [{ ...tag('military'), relevance: 6 }],
    };
    const stories = [row(1, [['military', 8]])];
    expect((await buildReport(source(stories, [weak]), daily, null, false)).sections[0]?.weak).toBeNull();
    const withWeak = await buildReport(source(stories, [weak]), daily, null, true);
    expect(withWeak.sections[0]?.weak).toEqual({
      total: 1,
      stories: [{ id: 9, title: 'w', source: 'r/x', sourceType: 'social', lastSeen: T }],
    });
    expect(withWeak.counts.weak).toBe(1);
  });
});

describe('story support', () => {
  const item = (n: number, source: string, at: string, role: StoryItem['role'] = 'evidence'): StoryItem => ({
    id: `news_article:${n}`,
    kind: 'news_article',
    role,
    source,
    sourceType: source.startsWith('r/') ? 'social' : 'news',
    text: `item ${n}`,
    url: null,
    publishedAt: at,
    note: null,
    thread: null,
  });

  it('counts independent sources from evidence only and flags one dominant source', () => {
    const d = storyDetail({ id: 1, title: 't', summary: null, status: 'open', firstSeen: T, lastSeen: T, tags: [] }, [
      item(1, 'r/worldnews', '2026-10-04T10:00:00.000Z'),
      item(2, 'r/worldnews', '2026-10-04T11:00:00.000Z'),
      item(3, 'r/worldnews', '2026-10-02T09:00:00.000Z'),
      item(4, 'rss:bbc', '2026-10-02T08:00:00.000Z'),
      item(5, 'galerts', '2026-10-04T12:00:00.000Z', 'restatement'),
    ]);
    expect(d.items.map((i) => i.id.split(':')[1])).toEqual(['4', '3', '1', '2', '5']);
    expect(d.support).toMatchObject({
      newsSources: 1,
      socialSources: 1,
      items: 5,
      evidence: 4,
      restatements: 1,
      activeDays: 2,
    });
    expect(d.support.concentration).toEqual({ source: 'r/worldnews', items: 3, totalItems: 5 });
    expect(d.support.evidencePerDay).toEqual([
      { date: '2026-10-02', count: 2 },
      { date: '2026-10-03', count: 0 },
      { date: '2026-10-04', count: 2 },
    ]);
  });
});
