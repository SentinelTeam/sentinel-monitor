// The digest routes, with a fake store: the shapes, the 404s and the bad dates.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { everyone } from '../../auth/access';
import { Digest, DigestKept, DigestList, type Digest as DigestType } from '../schemas';
import type { DigestStore } from '../store';
import { toSummary } from '../store';

const report = (date: string): DigestType['report'] => ({
  version: 1,
  date,
  window: { start: `${date}T00:00:00.000Z`, end: `${date}T06:00:00.000Z` },
  generatedAt: `${date}T07:00:00.000Z`,
  summary: 'The day in brief.',
  top: ['military.1'],
  sections: [
    { desk: 'military', label: 'Military', points: [{ id: 'military.1', headline: 'H', text: 'T', items: ['1'] }] },
  ],
  items: {
    '1': {
      kind: 'news_article',
      source: 'rss:bbc',
      title: 'Title',
      url: 'https://bbc.com/a',
      publishedAt: `${date}T01:00:00.000Z`,
      summary: 'S',
      importance: 7,
      scopes: ['military'],
    },
  },
  counts: { items: 1, points: 1, sections: 1 },
});
const digest = (id: number, date: string): DigestType => ({
  id,
  date,
  createdAt: `${date}T07:00:01.000Z`,
  report: report(date),
});
const stored = [digest(2, '2026-10-09'), digest(1, '2026-10-08')];

const store: DigestStore = {
  list: async () => stored.map(toSummary),
  get: async (date) => (date === 'latest' ? stored[0]! : stored.find((d) => d.date === date)) ?? null,
  kept: async (date) => {
    const d = date === 'latest' ? stored[0]! : stored.find((x) => x.date === date);
    return d
      ? {
          date: d.date,
          items: [{ ...d.report.items['1']!, id: '7', reportDate: null }],
          scopeLabels: { military: 'Military' },
        }
      : null;
  },
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp({ authenticate: everyone, digests: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

describe('digest routes', () => {
  it('lists the digests, newest first, in the contract', async () => {
    const { status, body } = await get('/digests');
    expect(status).toBe(200);
    const list = DigestList.parse(body);
    expect(list.digests.map((d) => d.date)).toEqual(['2026-10-09', '2026-10-08']);
    expect(list.digests[0]).toMatchObject({ items: 1, points: 1, sections: 1, summary: 'The day in brief.' });
  });

  it('returns one digest by date, and the newest as "latest"', async () => {
    expect(Digest.parse((await get('/digests/2026-10-08')).body).id).toBe(1);
    expect(Digest.parse((await get('/digests/latest')).body).date).toBe('2026-10-09');
  });

  it('404 for a date with no digest; 400 for a bad date', async () => {
    expect((await get('/digests/2026-01-01')).status).toBe(404);
    expect((await get('/digests/yesterday')).status).toBe(400);
  });

  it('returns the kept items a report left out, by date and as "latest"; 404 and 400 as for the report', async () => {
    const kept = DigestKept.parse((await get('/digests/2026-10-08/kept')).body);
    expect(kept).toMatchObject({ date: '2026-10-08', items: [{ id: '7', source: 'rss:bbc', reportDate: null }] });
    expect(kept.scopeLabels).toEqual({ military: 'Military' });
    expect(DigestKept.parse((await get('/digests/latest/kept')).body).date).toBe('2026-10-09');
    expect((await get('/digests/2026-01-01/kept')).status).toBe(404);
    expect((await get('/digests/yesterday/kept')).status).toBe(400);
  });

  it('accepts the first report, which has no reason or discussion link on its items', async () => {
    const { report: r } = Digest.parse(digest(1, '2026-10-08'));
    expect(r.items['1']!.reason).toBeUndefined();
    expect(r.items['1']!.discussionUrl).toBeUndefined();
  });

  it('with no store the list is empty and "latest" is a 404', async () => {
    const bare = createApp({ authenticate: everyone }).listen(0, '127.0.0.1');
    await new Promise((resolve) => bare.once('listening', resolve));
    const url = `http://127.0.0.1:${(bare.address() as AddressInfo).port}`;
    expect(await (await fetch(`${url}/digests`)).json()).toEqual({ digests: [] });
    expect((await fetch(`${url}/digests/latest`)).status).toBe(404);
    expect((await fetch(`${url}/digests/latest/kept`)).status).toBe(404);
    await new Promise((resolve) => bare.close(resolve));
  });
});
