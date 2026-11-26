// The app itself, over HTTP, with no store behind it: every reading route answers, and answers in the contract's shape.
// What each feature does with real rows is in its own test file.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { everyone } from '../auth/access';
import { BrowseItemList } from '../items/schemas';
import { ChanNewResponse, PossiblyNewResponse } from '../possibly-new/schemas';
import { DigestList } from '../digests/schemas';
import { MapResponse } from '../map/schemas';
import { WeeklyDigestList } from '../weekly-digests/schemas';

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';

beforeAll(async () => {
  server = createApp({ authenticate: everyone }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

describe('the app with no store', () => {
  it('answers the health check', async () => {
    expect(await get('/health')).toEqual({ status: 200, body: { ok: true } });
  });

  it.each([
    ['/digests', DigestList],
    ['/weekly-digests', WeeklyDigestList],
    ['/map', MapResponse],
    ['/items', BrowseItemList],
    ['/possibly-new', PossiblyNewResponse],
    ['/possibly-new-chan', ChanNewResponse],
  ])('%s is empty, in the shape of the contract', async (path, shape) => {
    const { status, body } = await get(path);
    expect(status).toBe(200);
    expect(() => shape.parse(body)).not.toThrow();
  });

  it('says so when there is nothing at an address', async () => {
    expect(await get('/nothing-here')).toEqual({ status: 404, body: { error: 'not found' } });
    expect((await get('/digests/latest')).status).toBe(404);
  });

  it('rejects bad input', async () => {
    expect((await get('/digests/yesterday')).status).toBe(400);
    expect((await get('/map/iran')).status).toBe(400);
    expect((await get('/map?days=0')).status).toBe(400);
  });
});
