import { describe, expect, it } from 'vitest';
import { WeeklySources } from '../steps/weekly-schema';
import {
  cleanClaims,
  cleanGroups,
  cleanStorylines,
  factsOf,
  offerSources,
  weekEndingOn,
  weeklyWindow,
} from '../steps/weekly';

describe('weeklyWindow', () => {
  it('is the week ending on the last Friday at 23:00 UTC', () => {
    expect(weeklyWindow(new Date('2026-10-09T23:00:00Z')).weekEnd).toBe('2026-10-09'); // exactly the hour
    expect(weeklyWindow(new Date('2026-10-10T08:00:00Z')).weekEnd).toBe('2026-10-09'); // Saturday morning: still that week
    expect(weeklyWindow(new Date('2026-10-09T22:59:00Z')).weekEnd).toBe('2026-10-02'); // Friday before the hour: last week's
  });
  it('covers seven dates, the last being the Friday', () => {
    const w = weekEndingOn('2026-10-09');
    expect(w.dates).toEqual([
      '2026-10-03',
      '2026-10-04',
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
      '2026-10-08',
      '2026-10-09',
    ]);
  });
});

describe('cleanStorylines', () => {
  const p = (n: number) => ({
    ref: `w${n}`,
    digestId: 1,
    date: '2026-10-07',
    desk: 'military',
    label: 'Military',
    pointId: `military.${n}`,
    headline: `Point ${n}`,
    text: `Text ${n}`,
    items: [],
  });
  const chunk = [p(1), p(2), p(3)];
  it('keeps what refers to points it was given, each point once', () => {
    const out = cleanStorylines(
      {
        storylines: [
          { headline: 'A', text: 'a', points: ['w1', 'w2', 'w9'] },
          { headline: 'B', text: 'b', points: ['w2'] },
        ],
      },
      chunk,
    );
    expect(out.map((s) => s.points.map((x) => x.ref))).toEqual([['w1', 'w2'], ['w3']]); // w9 unknown, w2 not twice, w3 left out → its own storyline
    expect(out[1]!.headline).toBe('Point 3');
  });
  it('drops a storyline with no text', () => {
    const out = cleanStorylines({ storylines: [{ headline: 'A', text: ' ', points: ['w1'] }] }, [p(1)]);
    expect(out).toEqual([{ headline: 'Point 1', text: 'Text 1', points: [p(1)] }]);
  });
});

describe('cleanGroups', () => {
  const p = (n: number) => ({
    ref: `w${n}`,
    digestId: 1,
    date: '2026-10-07',
    desk: 'military',
    label: 'Military',
    pointId: `military.${n}`,
    headline: `Point ${n}`,
    text: `Text ${n}`,
    items: [],
  });
  it('keeps each point once, drops unknown ids, and makes a group of any point left out', () => {
    const out = cleanGroups(
      {
        groups: [
          { headline: 'A', points: ['w1', 'w2', 'w9'] },
          { headline: 'B', points: ['w2'] },
        ],
      },
      [p(1), p(2), p(3)],
    );
    expect(out.map((g) => [g.headline, g.points.map((x) => x.ref)])).toEqual([
      ['A', ['w1', 'w2']],
      ['Point 3', ['w3']],
    ]);
  });
});

describe('factsOf', () => {
  const item = (key: string, over: Record<string, unknown> = {}) => ({
    key,
    kind: 'news_article',
    source: 'rss:a',
    importance: 5,
    scopes: ['military'],
    ...over,
  });
  const point = (items: ReturnType<typeof item>[]) => ({
    ref: 'w1',
    digestId: 1,
    date: '2026-10-07',
    desk: 'military',
    label: 'Military',
    pointId: 'military.1',
    headline: 'H',
    text: 'T',
    items,
  });
  it('takes the highest importance, counts distinct items by kind, and lists countries and sources by frequency', () => {
    const shared = item('1/1', { importance: 9, scopes: ['country:IRN', 'country:USA'] });
    const facts = factsOf([
      point([shared, item('1/2', { kind: 'tweet', source: '@acct', scopes: ['country:IRN'] })]),
      point([shared, item('1/3', { kind: 'reddit_post', source: 'r/worldnews', importance: 4 })]), // the shared item counts once
    ]);
    expect(facts.severity).toBe(9);
    expect(facts.regions).toEqual(['Iran', 'United States']);
    expect(facts.sources).toMatchObject({ news: 1, tweets: 1, reddit: 1 });
    expect(facts.sources.names).toHaveLength(3);
  });
  it('counts 4chan posts apart from Reddit', () => {
    const facts = factsOf([
      point([
        item('1/1'),
        item('1/2', { kind: 'chan_post', source: '4chan/g' }),
        item('1/3', { kind: 'chan_post', source: '4chan/biz' }),
        item('1/4', { kind: 'reddit_comment', source: 'r/x' }),
      ]),
    ]);
    expect(facts.sources).toMatchObject({ news: 1, tweets: 0, reddit: 1, chan: 2 });
    expect(facts.sources.names).toEqual(expect.arrayContaining(['4chan/g', '4chan/biz']));
  });
  it('has no severity without items', () => expect(factsOf([point([])]).severity).toBeUndefined());
});

describe('citations', () => {
  const src = (key: string, importance: number) => ({
    key,
    kind: 'news_article',
    source: 'rss:a',
    importance,
    scopes: [],
    title: `Title ${key}`,
    summary: `About ${key}`,
  });
  const point = (ref: string, items: ReturnType<typeof src>[]) => ({
    ref,
    digestId: 1,
    date: '2026-10-07',
    desk: 'military',
    label: 'Military',
    pointId: 'military.1',
    headline: `H ${ref}`,
    text: 'T',
    items,
  });

  it('offerSources shows the best sources of each point under short ids, an item behind two points once', () => {
    const shared = src('1/1', 9);
    const { user, byId } = offerSources(
      [point('w1', [src('1/2', 5), shared, src('1/3', 7)]), point('w2', [shared, src('1/4', 6)])],
      2,
    );
    expect([...byId].map(([id, x]) => [id, x.key])).toEqual([
      ['s1', '1/1'],
      ['s2', '1/3'],
      ['s3', '1/4'],
    ]); // best two of the first point, then the new one
    expect(user).toContain('s1 · news · rss:a · importance 9 · Title 1/1 — About 1/1');
    expect(user).not.toContain('1/2');
  });

  it('cleanClaims keeps only offered ids, once each, at most three, as item keys, and drops empty sentences', () => {
    const byId = new Map(['s1', 's2', 's3', 's4'].map((id, i) => [id, src(`1/${i + 1}`, 7)]));
    const out = cleanClaims(
      [
        { text: ' A. ', sources: ['s1', 's1', 's9', 's2', 's3', 's4'] },
        { text: '   ', sources: ['s1'] },
        { text: 'B.', sources: [] },
      ],
      byId,
    );
    expect(out).toEqual([
      { text: 'A.', sources: ['1/1', '1/2', '1/3'] },
      { text: 'B.', sources: [] },
    ]);
  });
});

describe('WeeklySources', () => {
  it('accepts a weekly made before 4chan (no chan count) and one made after', () => {
    expect(WeeklySources.safeParse({ news: 1, tweets: 0, reddit: 2, names: [] }).success).toBe(true);
    expect(WeeklySources.safeParse({ news: 1, tweets: 0, reddit: 2, chan: 3, names: ['4chan/g'] }).success).toBe(true);
    expect(WeeklySources.safeParse({ news: 1, tweets: 0, reddit: 2, chan: -1, names: [] }).success).toBe(false);
  });
});
