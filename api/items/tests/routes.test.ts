// GET /items over HTTP, with a store that only records what it was asked.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { everyone } from '../../auth/access';
import { BrowseItemList } from '../schemas';
import type { ItemQuery, ItemStore } from '../store';

let asked: ItemQuery[] = [];
let failWith: unknown = null;
const store: ItemStore = {
  items: async (q) => {
    asked.push(q);
    if (failWith) throw failWith;
    return [
      {
        key: 't5',
        kind: 'tweet',
        source: '@WhiteHouse',
        title: null,
        body: 'A statement',
        author: 'WhiteHouse',
        context: null,
        url: 'https://x.com/a/status/5',
        publishedAt: '2026-10-16T08:00:00.000Z',
        lang: 'en',
      },
    ];
  },
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp({ authenticate: everyone, items: store }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  asked = [];
  failWith = null;
});

const get = async (query = '') => {
  const res = await fetch(`${base}/items${query}`);
  return { status: res.status, body: await res.json() };
};

describe('GET /items', () => {
  it('needs nothing, answers in the contract, and by default asks for every kind, the last 24 hours, 50 items', async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(BrowseItemList.parse(r.body).items[0]!.key).toBe('t5');
    expect(asked).toHaveLength(1);
    expect(asked[0]!.kinds).toEqual([
      'news_article',
      'reddit_post',
      'reddit_comment',
      'tweet',
      'chan_post',
      'forum_comment',
    ]);
    expect(asked[0]!.limit).toBe(50);
    expect(Date.now() - asked[0]!.since.getTime()).toBeGreaterThan(86_400_000 - 5000);
    expect(Date.now() - asked[0]!.since.getTime()).toBeLessThan(86_400_000 + 5000);
  });

  it('passes on the kinds, the source, the words, the times and the limit', async () => {
    // Relative to now: the API refuses a start more than 30 days back, so a fixed date made this test fail once it was 30 days old.
    const since = new Date(Date.now() - 5 * 86_400_000);
    const before = new Date(Date.now() - 2 * 86_400_000);
    await get(
      `?kind=tweet,news_article&source=%40Alice&q=oil&since=${since.toISOString()}&before=${before.toISOString()}&limit=20`,
    );
    expect(asked[0]).toMatchObject({
      kinds: ['tweet', 'news_article'],
      source: '@Alice',
      q: 'oil',
      since,
      before,
      limit: 20,
    });
  });

  it('a list means tweets, and refuses other kinds with it', async () => {
    await get('?list=ca_users');
    expect(asked[0]).toMatchObject({ kinds: ['tweet'], list: 'ca_users' });
    asked = [];
    expect((await get('?list=econ&kind=reddit_post')).status).toBe(400);
    expect((await get('?list=Not%20Clean')).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it.each([
    ['kind=nonsense', 'unknown kind'],
    ['kind=tweet,nonsense', 'unknown kind'],
    ['limit=0', 'limit'],
    ['limit=201', 'limit'],
    ['q=a', 'q'],
    ['since=yesterday', 'since'],
    ['since=2020-01-01', '30 days'],
  ])('rejects ?%s', async (query, why) => {
    const r = await get(`?${query}`);
    expect(r.status).toBe(400);
    expect(r.body.error).toContain(why);
    expect(asked).toEqual([]);
  });

  it('asks the caller to narrow a search that takes too long', async () => {
    failWith = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    const r = await get('?q=oil');
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('takes too long');
  });
});
