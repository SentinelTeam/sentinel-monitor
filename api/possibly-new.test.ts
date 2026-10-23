// GET /possibly-new and POST /possibly-new/:id/feedback over HTTP, with a store that only records what it was asked.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';
import { everyone } from './auth/access';
import { PossiblyNewResponse } from './contract';
import { mockSource } from './mock/source';
import { orNone, POSSIBLY_NEW, type NoveltyQuery, type NoveltyStore } from './possibly-new';

const card = (id: number) => ({
  id,
  kind: 'news_article' as const,
  source: 'rss:bbc',
  title: `Title ${id}`,
  summary: `Summary ${id}`,
  importance: 8,
  publishedAt: '2026-10-20T08:00:00.000Z',
  url: `https://example.org/${id}`,
  discussionUrl: null,
});

let asked: NoveltyQuery[] = [];
let answered: { id: number; email: string; useful: boolean }[] = [];
let known = true; // whether the store knows the item
const store: NoveltyStore = {
  list: async (q) => {
    asked.push(q);
    return [{ ...card(5), similarity: 0.41, nearest: card(2), useful: null }];
  },
  feedback: async (id, email, useful) => {
    answered.push({ id, email, useful });
    return known;
  },
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, { authenticate: everyone, novelty: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  asked = [];
  answered = [];
  known = true;
});

const get = async (query = '') => {
  const res = await fetch(`${base}/possibly-new${query}`);
  return { status: res.status, body: await res.json() };
};
const post = async (path: string, body: unknown) => {
  const res = await fetch(`${base}/possibly-new${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

describe('GET /possibly-new', () => {
  it('answers in the contract with the rule it applied, and by default asks for 7 days, every kind, 50 items, for the person asking', async () => {
    const r = await get();
    expect(r.status).toBe(200);
    const parsed = PossiblyNewResponse.parse(r.body);
    expect(parsed).toMatchObject({ days: 7, ...POSSIBLY_NEW });
    expect(parsed.items[0]).toMatchObject({ id: 5, similarity: 0.41, nearest: { id: 2 }, useful: null });
    expect(asked).toEqual([{ days: 7, kinds: undefined, source: undefined, limit: 50, email: 'dev@localhost' }]);
  });

  it('passes the period, the kinds, the source and the limit on', async () => {
    await get('?days=30&kind=tweet,news_article&source=%20r/europe%20&limit=10');
    expect(asked[0]).toMatchObject({ days: 30, kinds: ['tweet', 'news_article'], source: 'r/europe', limit: 10 });
  });

  it.each(['?days=0', '?days=31', '?days=abc', '?limit=0', '?limit=201', '?kind=nothing', '?kind=tweet,nothing'])(
    'refuses %s',
    async (query) => {
      const r = await get(query);
      expect(r.status).toBe(400);
      expect(asked).toEqual([]);
    },
  );
});

describe('POST /possibly-new/:id/feedback', () => {
  it('saves the answer of the person asking', async () => {
    expect(await post('/12/feedback', { useful: false })).toEqual({ status: 200, body: { useful: false } });
    expect(answered).toEqual([{ id: 12, email: 'dev@localhost', useful: false }]);
  });

  it('says 404 for an item that has no score', async () => {
    known = false;
    const r = await post('/12/feedback', { useful: true });
    expect(r.status).toBe(404);
  });

  it.each([
    ['an id that is zero', '/0/feedback', { useful: true }],
    ['an answer that is not a boolean', '/12/feedback', { useful: 'yes' }],
    ['no answer', '/12/feedback', {}],
    ['more than the answer', '/12/feedback', { useful: true, note: 'x' }],
    ['a body that is not JSON', '/12/feedback', '{not json'],
  ])('refuses %s with 400', async (_what, path, body) => {
    expect((await post(path, body)).status).toBe(400);
    expect(answered).toEqual([]);
  });

  it('does not reach an id that is not a number: the access rule closes the path', async () => {
    expect((await post('/abc/feedback', { useful: true })).status).toBe(403);
    expect(answered).toEqual([]);
  });
});

describe('orNone', () => {
  it('gives the empty answer when the table does not exist yet, so a deploy before db:migrate does not break the page', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      await orNone(() => Promise.reject(Object.assign(new Error('no table'), { code: '42P01' })), ['empty']),
    ).toEqual(['empty']);
    warn.mockRestore();
  });

  it('passes on any other failure', async () => {
    await expect(orNone(() => Promise.reject(Object.assign(new Error('boom'), { code: '57014' })), [])).rejects.toThrow(
      'boom',
    );
    await expect(orNone(() => Promise.reject(new Error('plain')), [])).rejects.toThrow('plain');
  });

  it('gives the answer when there is one', async () => {
    expect(await orNone(async () => [1, 2], [])).toEqual([1, 2]);
  });
});

describe('a stranger', () => {
  it('may read the list, which is asked for no one in particular, and may not answer', async () => {
    const seen: NoveltyQuery[] = [];
    const strangerStore: NoveltyStore = { list: async (q) => (seen.push(q), []), feedback: async () => true };
    const server2 = createApp(mockSource, { authenticate: async () => null, novelty: strangerStore }).listen(
      0,
      '127.0.0.1',
    );
    await new Promise((resolve) => server2.once('listening', resolve));
    const url = `http://127.0.0.1:${(server2.address() as AddressInfo).port}/possibly-new`;
    try {
      const read = await fetch(url);
      expect(read.status).toBe(200);
      expect(seen[0]!.email).toBeNull();
      const answer = await fetch(`${url}/12/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ useful: true }),
      });
      expect(answer.status).toBe(401);
    } finally {
      await new Promise((resolve) => server2.close(resolve));
    }
  });
});
