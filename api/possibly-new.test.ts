// GET /possibly-new over HTTP, with a store that only records what it was asked.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';
import { everyone } from './auth/access';
import { ChanNewResponse, PossiblyNewResponse } from './contract';
import { mockSource } from './mock/source';
import {
  CHAN_NEW,
  orNone,
  POSSIBLY_NEW,
  type ChanNoveltyQuery,
  type NoveltyQuery,
  type NoveltyStore,
} from './possibly-new';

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
const store: NoveltyStore = {
  list: async (q) => {
    asked.push(q);
    return [{ ...card(5), similarity: 0.41, nearest: card(2) }];
  },
  listChan: async (q) => {
    askedChan.push(q);
    return [
      {
        id: 9,
        board: 'g',
        subject: 'A thread',
        text: 'Its first post',
        url: 'https://boards.4chan.org/g/thread/1#p1',
        publishedAt: '2026-10-20T08:00:00.000Z',
        similarity: 0.3,
        nearest: null,
      },
    ];
  },
};
let askedChan: ChanNoveltyQuery[] = [];

const servers: ReturnType<ReturnType<typeof createApp>['listen']>[] = [];
async function start(authenticate: Parameters<typeof createApp>[1]['authenticate']): Promise<string> {
  const server = createApp(mockSource, { authenticate, novelty: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
let base = '';
beforeAll(async () => {
  base = await start(everyone);
});
afterAll(() => Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve)))));
beforeEach(() => {
  asked = [];
  askedChan = [];
});

const get = async (query = '', at = base) => {
  const res = await fetch(`${at}/possibly-new${query}`);
  return { status: res.status, body: await res.json() };
};

describe('GET /possibly-new', () => {
  it('answers in the contract with the rule it applied, and by default asks for 7 days, every kind, 50 items', async () => {
    const r = await get();
    expect(r.status).toBe(200);
    const parsed = PossiblyNewResponse.parse(r.body);
    expect(parsed).toMatchObject({ days: 7, ...POSSIBLY_NEW });
    expect(parsed.items[0]).toMatchObject({ id: 5, similarity: 0.41, nearest: { id: 2 } });
    expect(asked).toEqual([{ days: 7, kinds: undefined, source: undefined, limit: 50 }]);
  });

  it('passes the period, the kinds, the source and the limit on', async () => {
    await get('?days=30&kind=tweet,news_article&source=%20r/europe%20&limit=10');
    expect(asked[0]).toMatchObject({ days: 30, kinds: ['tweet', 'news_article'], source: 'r/europe', limit: 10 });
  });

  it.each(['?days=0', '?days=31', '?days=abc', '?limit=0', '?limit=201', '?kind=nothing', '?kind=tweet,nothing'])(
    'refuses %s',
    async (query) => {
      expect((await get(query)).status).toBe(400);
      expect(asked).toEqual([]);
    },
  );

  it('is read by a stranger, who is signed in as nobody', async () => {
    const at = await start(async () => null);
    expect((await get('', at)).status).toBe(200);
  });

  it('has no way to answer whether a flag was useful: the answers are switched off, so the change is closed to everyone', async () => {
    const res = await fetch(`${base}/possibly-new/5/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ useful: true }),
    });
    expect(res.status).toBe(403);
  });
});

describe('GET /possibly-new-chan', () => {
  const getChan = async (query = '', at = base) => {
    const res = await fetch(`${at}/possibly-new-chan${query}`);
    return { status: res.status, body: await res.json() };
  };

  it('answers in the contract with the rule it applied, and by default asks for 7 days, every board, 50 items', async () => {
    const r = await getChan();
    expect(r.status).toBe(200);
    expect(ChanNewResponse.parse(r.body)).toMatchObject({ days: 7, ...CHAN_NEW });
    expect(askedChan).toEqual([{ days: 7, board: undefined, limit: 50 }]);
  });

  it('passes the period, the board and the limit on, and refuses what makes no sense', async () => {
    await getChan('?days=30&board=%20biz%20&limit=10');
    expect(askedChan[0]).toEqual({ days: 30, board: 'biz', limit: 10 });
    for (const q of ['?days=0', '?days=31', '?limit=201']) expect((await getChan(q)).status).toBe(400);
  });

  it("is not read by a stranger: the text is 4chan's own", async () => {
    const at = await start(async () => null);
    expect((await getChan('', at)).status).toBe(401);
  });

  it('is not read by a reader, but by an analyst', async () => {
    const as = (role: 'reader' | 'analyst') => start(async () => ({ email: 'a@x.test', name: 'A', role }));
    expect((await getChan('', await as('reader'))).status).toBe(403);
    expect((await getChan('', await as('analyst'))).status).toBe(200);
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
