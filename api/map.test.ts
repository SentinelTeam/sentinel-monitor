// GET /map and GET /map/:code over HTTP, with a store that only records what it was asked.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { everyone } from './auth/access';
import { MapCountryResponse, MapResponse } from './contract';
import type { MapStore } from './map';
import { mockSource } from './mock/source';

let asked: { code?: string; days: number; limit?: number; compare?: boolean }[] = [];
const store: MapStore = {
  countries: async (days, compare = false) => {
    asked.push({ days, compare });
    const previous = (n: number) => (compare ? n : null);
    return [{ code: 'IRN', numeric: '364', name: 'Iran', items: 12, important: 5, previous: previous(8) }, { code: 'XKX', numeric: null, name: 'XKX', items: 1, important: 0, previous: previous(0) }];
  },
  items: async (code, days, limit) => {
    asked.push({ code, days, limit });
    return [{ id: 7, kind: 'news_article', source: 'Reuters', title: 'Talks stall', summary: 'Talks stalled again.', importance: 9, publishedAt: '2026-10-19T08:00:00.000Z', url: 'https://example.org/a', discussionUrl: null }];
  },
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, { authenticate: everyone, map: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  asked = [];
});

const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

describe('GET /map', () => {
  it('answers in the contract, for the last 7 days unless told otherwise', async () => {
    const r = await get('/map');
    expect(r.status).toBe(200);
    expect(MapResponse.parse(r.body).countries[0]).toMatchObject({ code: 'IRN', numeric: '364', items: 12 });
    expect(asked).toEqual([{ days: 7, compare: false }]);
    expect(MapResponse.parse(r.body).countries[0]?.previous).toBeNull();
  });

  it('counts the period before as well when asked (?compare=1), and only then', async () => {
    const r = await get('/map?days=3&compare=1');
    expect(MapResponse.parse(r.body).countries[0]).toMatchObject({ items: 12, previous: 8 });
    expect(asked).toEqual([{ days: 3, compare: true }]);
    expect((await get('/map?compare=2')).status).toBe(400);
  });

  it('keeps a country that has no outline, with a null number', async () => {
    expect((await get('/map')).body.countries[1]).toMatchObject({ code: 'XKX', numeric: null });
  });

  it.each(['days=0', 'days=31', 'days=abc'])('refuses ?%s', async (q) => {
    expect((await get(`/map?${q}`)).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe('GET /map/:code', () => {
  it('answers with the top 20 items of the country, named', async () => {
    const r = await get('/map/IRN?days=3');
    expect(r.status).toBe(200);
    expect(MapCountryResponse.parse(r.body)).toMatchObject({ days: 3, country: 'IRN', name: 'Iran' });
    expect(asked).toEqual([{ code: 'IRN', days: 3, limit: 20 }]);
  });

  it.each(['iran', 'IR', 'IRNN', '12A'])('refuses the code %s', async (code) => {
    expect((await get(`/map/${code}`)).status).toBe(400);
    expect(asked).toEqual([]);
  });
});
