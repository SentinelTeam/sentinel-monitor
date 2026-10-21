// GET /map and GET /map/:code over HTTP, with a store that only records what it was asked.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { everyone } from './auth/access';
import { MapCountryResponse, MapResponse } from './contract';
import { orNoPlaces, type MapStore } from './map';
import { mockSource } from './mock/source';

let asked: { code?: string; days: number; limit?: number; place?: string | null; places?: boolean }[] = [];
const store: MapStore = {
  countries: async (days) => {
    asked.push({ days });
    return [
      {
        code: 'IRN',
        numeric: '364',
        name: 'Iran',
        items: 12,
        level: 'critical',
        maxImportance: 10,
        sources: 7,
        headline: 'Talks stall',
      },
      { code: 'XKX', numeric: null, name: 'XKX', items: 1, level: 'low', maxImportance: 6, sources: 0, headline: null },
    ];
  },
  items: async (code, days, limit, place = null) => {
    asked.push({ code, days, limit, place });
    return [
      {
        id: 7,
        kind: 'news_article',
        source: 'Reuters',
        title: 'Talks stall',
        summary: 'Talks stalled again.',
        importance: 9,
        publishedAt: '2026-10-19T08:00:00.000Z',
        url: 'https://example.org/a',
        discussionUrl: null,
      },
    ];
  },
  places: async (code, days, limit) => {
    asked.push({ code, days, limit, places: true });
    return [
      {
        key: 'water:strait of hormuz',
        name: 'Strait of Hormuz',
        kind: 'water',
        country: '',
        items: 11,
        maxImportance: 9,
      },
    ];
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
    expect(MapResponse.parse(r.body).countries[0]).toMatchObject({
      code: 'IRN',
      numeric: '364',
      items: 12,
      level: 'critical',
    });
    expect(MapResponse.parse(r.body)).toMatchObject({ criticalSources: 5, criticalDays: 3 });
    expect(asked).toEqual([{ days: 7 }]);
  });

  it('says the days that count as recent: the period when it is shorter than 3 days', async () => {
    expect((await get('/map?days=1')).body).toMatchObject({ criticalDays: 1 });
    expect((await get('/map?days=30')).body).toMatchObject({ criticalDays: 3 });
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
  it('answers with the top 20 items of the country and the 30 places they name, named', async () => {
    const r = await get('/map/IRN?days=3');
    expect(r.status).toBe(200);
    expect(MapCountryResponse.parse(r.body)).toMatchObject({ days: 3, country: 'IRN', name: 'Iran', place: null });
    expect(r.body.places).toEqual([
      {
        key: 'water:strait of hormuz',
        name: 'Strait of Hormuz',
        kind: 'water',
        country: '',
        items: 11,
        maxImportance: 9,
      },
    ]);
    expect(asked).toEqual(
      expect.arrayContaining([
        { code: 'IRN', days: 3, limit: 20, place: null },
        { code: 'IRN', days: 3, limit: 30, places: true },
      ]),
    );
  });

  it('keeps only the items of a place, and says which', async () => {
    const r = await get('/map/IRN?place=water:strait%20of%20hormuz');
    expect(r.status).toBe(200);
    expect(r.body.place).toBe('water:strait of hormuz');
    expect(asked).toEqual(
      expect.arrayContaining([{ code: 'IRN', days: 7, limit: 20, place: 'water:strait of hormuz' }]),
    );
  });

  it.each(['strait of hormuz', 'water:', 'harbour:x', 'water:a;drop', "water:a'b"])(
    'refuses the place %s',
    async (place) => {
      expect((await get(`/map/IRN?place=${encodeURIComponent(place)}`)).status).toBe(400);
      expect(asked).toEqual([]);
    },
  );

  it.each(['iran', 'IR', 'IRNN', '12A'])('refuses the code %s', async (code) => {
    expect((await get(`/map/${code}`)).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe('the places before migration 0011', () => {
  it('names none when the table does not exist (Postgres 42P01), so every click on a country does not fail', async () => {
    const missing = Object.assign(new Error('relation "item_places" does not exist'), { code: '42P01' });
    expect(
      await orNoPlaces(async () => {
        throw missing;
      }),
    ).toEqual([]);
    expect(await orNoPlaces(async () => [1, 2])).toEqual([1, 2]);
  });

  it('lets any other failure through: a real error is not hidden', async () => {
    await expect(
      orNoPlaces(async () => {
        throw Object.assign(new Error('boom'), { code: '57014' });
      }),
    ).rejects.toThrow('boom');
    await expect(
      orNoPlaces(async () => {
        throw new Error('plain');
      }),
    ).rejects.toThrow('plain');
  });
});
