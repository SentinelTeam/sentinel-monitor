// The lookup routes over HTTP, with a store that only records what it was asked. Who is asking is a header (x-test-user), as in twitter.test.ts.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { Authenticate } from './auth/access';
import { Lookup, LookupCreated, LookupList } from './contract';
import { noLookups, type LookupStore } from './lookups';
import { mockSource } from './mock/source';

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  if (who === 'admin' || who === 'analyst' || who === 'reader')
    return { email: `${who}@example.org`, name: who, role: who };
  return null;
};

let calls: [string, ...unknown[]][] = [];
let cancelled: Awaited<ReturnType<LookupStore['cancel']>> = 'cancelled';
const summary = {
  id: 4,
  createdAt: '2026-11-12T08:00:00.000Z',
  description: 'Ebola passed 11,000 cases',
  days: 3,
  status: 'done' as const,
  found: 1,
  costUsd: 0.02,
  error: null,
};
const store: LookupStore = {
  ...noLookups,
  create: async (d, days) => (calls.push(['create', d, days]), { id: 4 }),
  list: async () => [summary],
  get: async (id) =>
    id === 4
      ? {
          ...summary,
          result: {
            summary: '## What we have\nIt passed 11,000 [n1].',
            items: [
              {
                key: 'n1',
                kind: 'news_article',
                source: 'rss:rt',
                title: 'Ebola outbreak tops 11,000 cases',
                summary: 'The count passed 11,000.',
                url: 'https://example.org/a',
                discussionUrl: null,
                publishedAt: '2026-11-11T08:00:00.000Z',
                lang: 'en',
                similarity: 0.78,
                copies: 1,
                cited: true,
              },
            ],
          },
        }
      : null,
  cancel: async (id) => (calls.push(['cancel', id]), cancelled),
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, { authenticate, lookups: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  calls = [];
  cancelled = 'cancelled';
});

async function send(method: string, path: string, body?: unknown, who: string | null = 'analyst') {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(who && { 'x-test-user': who }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('lookups', () => {
  it('lists them and reads one, for an analyst', async () => {
    expect(LookupList.parse((await send('GET', '/lookups')).body).lookups).toHaveLength(1);
    const one = await send('GET', '/lookups/4');
    expect(one.status).toBe(200);
    expect(Lookup.parse(one.body).result!.items[0]!.cited).toBe(true);
    expect((await send('GET', '/lookups/99')).status).toBe(404);
    expect((await send('GET', '/lookups/abc')).status).toBe(400);
  });

  it('is closed to a reader and to a stranger', async () => {
    expect((await send('GET', '/lookups', undefined, 'reader')).status).toBe(403);
    expect((await send('POST', '/lookups', { description: 'Ebola passed 11,000 cases' }, 'reader')).status).toBe(403);
    expect((await send('GET', '/lookups', undefined, null)).status).toBe(401);
  });

  it('starts one, with 3 days when none is given', async () => {
    const r = await send('POST', '/lookups', { description: '  Ebola passed 11,000 cases  ' });
    expect(r.status).toBe(201);
    expect(LookupCreated.parse(r.body).id).toBe(4);
    expect(calls).toEqual([['create', 'Ebola passed 11,000 cases', 3]]);
  });

  it('refuses a description that is too short or too long, a period out of range, and fields it does not know', async () => {
    expect((await send('POST', '/lookups', { description: 'Ebola' })).status).toBe(400);
    expect((await send('POST', '/lookups', { description: 'x'.repeat(1001) })).status).toBe(400);
    expect((await send('POST', '/lookups', { description: 'Ebola passed 11,000 cases', days: 31 })).status).toBe(400);
    expect((await send('POST', '/lookups', { description: 'Ebola passed 11,000 cases', list: 'econ' })).status).toBe(
      400,
    );
    expect(calls).toEqual([]);
  });

  it('cancels one, and says when it is already finished or unknown', async () => {
    expect((await send('DELETE', '/lookups/4')).body).toEqual({ id: 4, status: 'cancelled' });
    cancelled = 'finished';
    expect((await send('DELETE', '/lookups/4')).status).toBe(409);
    cancelled = 'unknown';
    expect((await send('DELETE', '/lookups/4')).status).toBe(404);
  });
});
