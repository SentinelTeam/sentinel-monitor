// GET /trends over HTTP, with a store that only records what it was asked.
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TrendsResponse } from '../schemas';
import { trendsRouter } from '../routes';
import type { TrendsStore } from '../store';

let asked: { from: string; to: string }[] = [];
const store: TrendsStore = {
  counts: async (from, to) => {
    asked.push({ from, to });
    return [{ week: '2026-12-21', topic: 'military', importance: 9, items: 7 }];
  },
};

let server: ReturnType<ReturnType<typeof express>['listen']>;
let base = '';
beforeAll(async () => {
  const app = express();
  app.use(
    '/trends',
    trendsRouter(store, () => new Date('2026-12-30T10:00:00Z')),
  );
  server = app.listen(0, '127.0.0.1');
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

describe('GET /trends', () => {
  it('asks the store for the weeks that are over, and answers in the shape of the contract', async () => {
    const { status, body } = await get('/trends?weeks=3');
    expect(status).toBe(200);
    const trends = TrendsResponse.parse(body);
    expect(trends.weeks).toEqual(['2026-12-07', '2026-12-14', '2026-12-21']);
    expect(asked).toEqual([{ from: '2026-12-07', to: '2026-12-28' }]);
    expect(trends.topics.find((t) => t.key === 'military')?.counts.map((row) => row[2])).toEqual([7, 7, 7, 7]);
  });

  it('gives twelve weeks when none is asked for, cut at the first week that can be compared', async () => {
    const trends = TrendsResponse.parse((await get('/trends')).body);
    expect(trends.weeks[0]).toBe('2026-10-26');
    expect(trends.weeks.at(-1)).toBe('2026-12-21');
  });

  it('rejects a number of weeks it cannot give', async () => {
    for (const weeks of ['0', '27', 'many']) expect((await get(`/trends?weeks=${weeks}`)).status).toBe(400);
    expect(asked).toEqual([]);
  });
});
