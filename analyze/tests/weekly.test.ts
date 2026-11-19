import { describe, expect, it } from 'vitest';
import { WeeklySources } from '../steps/weekly-schema';
import {
  cleanClaims,
  cleanGroups,
  cleanStorylines,
  datesAfterSources,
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
  it('counts forum comments apart from Reddit and news', () => {
    const facts = factsOf([
      point([
        item('1/1'),
        item('1/2', { kind: 'forum_comment', source: 'lesswrong' }),
        item('1/3', { kind: 'forum_comment', source: 'ea-forum' }),
        item('1/4', { kind: 'reddit_comment', source: 'r/x' }),
      ]),
    ]);
    expect(facts.sources).toMatchObject({ news: 1, tweets: 0, reddit: 1, chan: 0, forums: 2 });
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

describe('the days in the weekly', () => {
  const dated = (key: string, published: string) => ({
    key,
    kind: 'news_article',
    source: 'rss:a',
    importance: 7,
    scopes: [],
    title: `Title ${key}`,
    summary: `About ${key}`,
    published,
  });
  const point = (items: ReturnType<typeof dated>[]) => ({
    ref: 'w1',
    digestId: 1,
    date: '2026-10-30',
    desk: 'ai',
    label: 'AI',
    pointId: 'ai.1',
    headline: 'H',
    text: 'T',
    items,
  });

  it('a point is shown as reported on its report day, and each source with the day it was published', () => {
    const { user } = offerSources([point([dated('1/1', '2026-10-29')])], 2);
    expect(user).toContain('reported 10-30 · H');
    expect(user).toContain('s1 · news · rss:a · importance 7 · published 10-29 · Title 1/1 — About 1/1');
  });

  it('a source without a known day is shown as before', () => {
    const { published: _day, ...undated } = dated('1/1', '');
    const { user } = offerSources([point([undated as never])], 2);
    expect(user).toContain('s1 · news · rss:a · importance 7 · Title 1/1');
  });

  describe('datesAfterSources', () => {
    it('finds the day the 2026-10-30 weekly gave a post published on the 29th, and the Bangladesh one', () => {
      expect(
        datesAfterSources('On October 30, OpenAI said it had expanded misalignment monitoring.', ['2026-10-29']),
      ).toEqual(['2026-10-30']);
      expect(datesAfterSources('On October 29, the directorate reported two more deaths.', ['2026-10-28'])).toEqual([
        '2026-10-29',
      ]);
    });
    it('is quiet when the day is not after the sources, or an earlier one', () => {
      expect(datesAfterSources('On October 29, OpenAI said it.', ['2026-10-29'])).toEqual([]);
      expect(
        datesAfterSources('The outbreak began on 15 May and passed 10,000 by October 20.', ['2026-10-29']),
      ).toEqual([]);
    });
    it('reads the day after or before the month, with abbreviations and ordinals, and uses the latest source', () => {
      expect(datesAfterSources('By 30 Oct. the toll rose; on Oct 31st it fell.', ['2026-10-27', '2026-10-28'])).toEqual(
        ['2026-10-30', '2026-10-31'],
      );
      expect(datesAfterSources('On October 28 it rose.', ['2026-10-27', '2026-10-28'])).toEqual([]);
    });
    it('leaves a sentence about the future alone: a start date, a deadline', () => {
      expect(
        datesAfterSources('The White House initially gave October 29 as the start date of the ceasefire.', [
          '2026-10-24',
        ]),
      ).toEqual([]);
      expect(datesAfterSources('Agencies must patch by the October 29 deadline.', ['2026-10-27'])).toEqual([]);
    });
    it('does not take other words for months, and leaves a sentence with no source day alone', () => {
      expect(
        datesAfterSources('Officials declared 12 provinces and the council may 5 times meet in March.', ['2026-10-01']),
      ).toEqual([]);
      expect(datesAfterSources('On October 30, it happened.', [''])).toEqual([]);
      expect(datesAfterSources('On October 30, it happened.', [])).toEqual([]);
    });
  });
});

describe('WeeklySources', () => {
  it('accepts a weekly made before 4chan (no chan count) and one made after', () => {
    expect(WeeklySources.safeParse({ news: 1, tweets: 0, reddit: 2, names: [] }).success).toBe(true);
    expect(WeeklySources.safeParse({ news: 1, tweets: 0, reddit: 2, chan: 3, names: ['4chan/g'] }).success).toBe(true);
    expect(WeeklySources.safeParse({ news: 1, tweets: 0, reddit: 2, chan: -1, names: [] }).success).toBe(false);
  });
});
