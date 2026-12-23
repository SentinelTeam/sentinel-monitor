// The weekly digest routes, with a fake store: the shapes, the 404s and the bad dates.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { everyone } from '../../auth/access';
import { WeeklyDigest, WeeklyDigestList, WeeklySourceItems, type WeeklyDigest as WeeklyType } from '../schemas';
import { pointSources, toWeeklySummary, withFacts, type WeeklyDigestStore } from '../store';

const weekly = (id: number, weekEnd: string): WeeklyType => ({
  id,
  weekEnd,
  createdAt: `${weekEnd}T23:30:00.000Z`,
  report: {
    version: 1,
    weekEnd,
    days: [{ date: weekEnd, digestId: 7 }],
    generatedAt: `${weekEnd}T23:30:00.000Z`,
    summary: 'The week in brief.',
    top: ['military.1'],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        storylines: [
          {
            id: 'military.1',
            headline: 'H',
            text: 'T',
            dates: [weekEnd],
            points: [{ digestId: 7, pointId: 'military.1' }],
          },
        ],
      },
    ],
    counts: { days: 1, points: 1, storylines: 1, sections: 1 },
  },
  points: {
    '7/military.1': {
      date: weekEnd,
      headline: 'A daily point',
      sources: { news: 1, tweets: 0, reddit: 0, chan: 0 },
      items: [
        {
          key: '7/1',
          kind: 'news_article',
          source: 'rss:bbc',
          title: 'Title',
          url: 'https://bbc.com/a',
          discussionUrl: null,
          publishedAt: `${weekEnd}T01:00:00.000Z`,
          importance: 7,
        },
      ],
    },
  },
});
const stored = [weekly(2, '2026-10-09'), weekly(1, '2026-10-02')];
const aiWeek = { ...weekly(3, '2026-10-09'), report: { ...weekly(3, '2026-10-09').report, topic: 'ai' } };
// Like the real store: a topic weekly is only returned when its topic is asked for.
const pick = (topic?: string) => (topic === 'ai' ? [aiWeek] : stored);
const store: WeeklyDigestStore = {
  list: async (topic) => pick(topic).map(toWeeklySummary),
  get: async (date, topic, clusters) => {
    const w = date === 'latest' ? pick(topic)[0]! : pick(topic).find((d) => d.weekEnd === date);
    return w ? (clusters ? { ...w, clusters: { military: [['military.1']] } } : w) : null;
  },
  items: async (date, source, topic) => {
    const w = date === 'latest' ? pick(topic)[0]! : pick(topic).find((d) => d.weekEnd === date);
    if (!w) return null;
    const item = Object.values(w.points)[0]!.items[0]!;
    const storyline = { id: 'military.1', headline: 'A storyline', desk: 'Military' };
    return {
      weekEnd: w.weekEnd,
      source,
      items: item.source === source ? [{ ...item, summary: 'S', scopes: ['military'], storyline }] : [],
      scopeLabels: (item.source === source ? { military: 'Military' } : {}) as Record<string, string>,
    };
  },
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp({ authenticate: everyone, weekly: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

describe('weekly digest routes', () => {
  it('lists the weeks, newest first, in the contract', async () => {
    const { status, body } = await get('/weekly-digests');
    expect(status).toBe(200);
    const list = WeeklyDigestList.parse(body);
    expect(list.digests.map((d) => d.weekEnd)).toEqual(['2026-10-09', '2026-10-02']);
    expect(list.digests[0]).toMatchObject({ days: 1, points: 1, storylines: 1, summary: 'The week in brief.' });
  });
  it('returns one week by the date of its last day, and the newest as latest', async () => {
    expect(WeeklyDigest.parse((await get('/weekly-digests/2026-10-02')).body).id).toBe(1);
    expect(WeeklyDigest.parse((await get('/weekly-digests/latest')).body).weekEnd).toBe('2026-10-09');
  });
  it('404s a week with no report and 400s a bad date', async () => {
    expect((await get('/weekly-digests/2026-01-01')).status).toBe(404);
    // The blocks of similar storylines come only when asked for.
    expect(WeeklyDigest.parse((await get('/weekly-digests/latest')).body).clusters).toBeUndefined();
    expect(WeeklyDigest.parse((await get('/weekly-digests/latest?clusters=1')).body).clusters).toEqual({
      military: [['military.1']],
    });
    expect((await get('/weekly-digests/yesterday')).status).toBe(400);
  });
  it('returns a topic weekly only when its topic is asked for, and rejects an unknown topic', async () => {
    expect(WeeklyDigest.parse((await get('/weekly-digests/latest')).body).id).toBe(2); // the general one
    expect(WeeklyDigest.parse((await get('/weekly-digests/latest?topic=ai')).body)).toMatchObject({ id: 3 });
    expect((await get('/weekly-digests?topic=ai')).body.digests.map((d: { id: number }) => d.id)).toEqual([3]);
    expect((await get('/weekly-digests?topic=cats')).status).toBe(400);
  });
  it('returns the items of one source of a week; none for a source it does not have; 400 without a source', async () => {
    const got = WeeklySourceItems.parse((await get('/weekly-digests/2026-10-09/items?source=rss%3Abbc')).body);
    expect(got).toMatchObject({ weekEnd: '2026-10-09', source: 'rss:bbc', scopeLabels: { military: 'Military' } });
    expect(got.items).toMatchObject([
      { key: '7/1', summary: 'S', scopes: ['military'], storyline: { id: 'military.1' } },
    ]);
    expect(WeeklySourceItems.parse((await get('/weekly-digests/latest/items?source=X')).body).items).toEqual([]);
    expect((await get('/weekly-digests/latest/items')).status).toBe(400);
    expect((await get('/weekly-digests/2026-01-01/items?source=X')).status).toBe(404);
    expect((await get('/weekly-digests/latest/items?source=X&topic=nope')).status).toBe(400);
  });

  it('is empty without a store', async () => {
    const bare = createApp({ authenticate: everyone }).listen(0, '127.0.0.1');
    await new Promise((resolve) => bare.once('listening', resolve));
    const url = `http://127.0.0.1:${(bare.address() as AddressInfo).port}`;
    expect(await (await fetch(`${url}/weekly-digests`)).json()).toEqual({ digests: [] });
    expect((await fetch(`${url}/weekly-digests/latest`)).status).toBe(404);
    await new Promise((resolve) => bare.close(resolve));
  });
});

describe('withFacts', () => {
  const item = (importance: number) => ({
    key: '7/1',
    kind: 'news_article',
    source: 'rss:bbc',
    importance,
    scopes: ['country:IRN'],
  });
  it('adds severity, regions and sources to a weekly that lacks them, and orders storylines by severity', () => {
    const base = weekly(1, '2026-10-09').report;
    const lacking = {
      ...base,
      sections: [
        {
          ...base.sections[0]!,
          storylines: [
            {
              id: 'military.1',
              headline: 'Low',
              text: 't',
              dates: ['2026-10-09'],
              points: [{ digestId: 7, pointId: 'a' }],
            },
            {
              id: 'military.2',
              headline: 'High',
              text: 't',
              dates: ['2026-10-09'],
              points: [{ digestId: 7, pointId: 'b' }],
            },
          ],
        },
      ],
    };
    const out = withFacts(
      lacking,
      new Map([
        ['7/a', [item(5)]],
        ['7/b', [item(9)]],
      ]),
    );
    expect(out.sections[0]!.storylines.map((l) => [l.headline, l.severity])).toEqual([
      ['High', 9],
      ['Low', 5],
    ]);
    expect(out.sections[0]!.storylines[0]).toMatchObject({
      regions: ['Iran'],
      sources: { news: 1, tweets: 0, reddit: 0 },
    });
  });
  it('leaves a weekly that has them as it is', () => {
    const base = weekly(1, '2026-10-09').report;
    const has = {
      ...base,
      sections: [{ ...base.sections[0]!, storylines: [{ ...base.sections[0]!.storylines[0]!, severity: 3 }] }],
    };
    expect(withFacts(has, new Map())).toEqual(has);
  });
});

describe('pointSources', () => {
  it('counts the distinct items by kind, in the shape the contract accepts', () => {
    const mk = (key: string, kind: string) => ({ key, kind, source: 's', importance: 7, scopes: [] });
    const sources = pointSources([
      mk('1/1', 'news_article'),
      mk('1/2', 'tweet'),
      mk('1/3', 'reddit_comment'),
      mk('1/4', 'reddit_post'),
      mk('1/5', 'chan_post'),
      mk('1/6', 'forum_comment'),
      mk('1/1', 'news_article'),
    ]);
    expect(sources).toEqual({ news: 1, tweets: 1, reddit: 2, chan: 1, forums: 1 });
    const point = { date: '2026-10-07', headline: 'H', sources, items: [] };
    expect(WeeklyDigest.shape.points.parse({ '7/a': point })).toEqual({ '7/a': point });
  });
});
