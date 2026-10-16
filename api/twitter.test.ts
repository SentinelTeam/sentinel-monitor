// The Twitter settings routes over HTTP, with a store that only records what it was asked: who may change things, and what is read from a request.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { TwitterAccountList, TwitterAddResult, TwitterAsk, TwitterAskCreated, TwitterAskList, TwitterListList, TwitterReplaceResult, TwitterTweetList } from './contract';
import { mockSource } from './mock/source';
import { noTwitter, type TwitterStore } from './twitter-accounts';
import { noAsks, type AskStore, type CreateResult, type NewAsk } from './twitter-asks';

const TOKEN = 'a-long-secret';
let calls: [string, ...unknown[]][] = [];
let removal: Awaited<ReturnType<TwitterStore['remove']>> = 'removed';
let deleted = 1;
let created: CreateResult = { id: 7, total: 120, estimateUsd: 0.31 };
let cancelled: Awaited<ReturnType<AskStore['cancel']>> = 'cancelled';
const askSummary = { id: 7, createdAt: '2026-10-16T08:00:00.000Z', filterQuestion: 'Is it about oil?', summaryQuestion: 'What is said?', list: 'econ', usernames: [], windowStart: '2026-10-09T08:00:00.000Z', windowEnd: '2026-10-16T08:00:00.000Z', status: 'filtering' as const, total: 120, processed: 25, passed: 4, estimateUsd: 0.31, costUsd: 0.0016, error: null };
const asks: AskStore = {
  ...noAsks,
  create: async (a: NewAsk) => (calls.push(['createAsk', a]), created),
  list: async () => [askSummary],
  get: async (id) => (id === 7 ? { ...askSummary, result: null, matches: [] } : null),
  cancel: async (id) => (calls.push(['cancelAsk', id]), cancelled),
};

const store: TwitterStore = {
  ...noTwitter,
  tweets: async (...a) => (calls.push(['tweets', ...a]), [{ id: '1', account: 'WhiteHouse', author: 'WhiteHouse', body: 'A statement', url: 'https://x.com/WhiteHouse/status/1', publishedAt: '2026-10-15T09:00:00.000Z', isRetweet: false, lang: 'en' }]),
  accounts: async () => [{ username: 'WhiteHouse', lists: ['whitehouse'], tier: 0, status: 'active', nextPollAt: '2026-10-15T10:00:00.000Z', intervalSeconds: 900, lastError: null }],
  lists: async () => [{ name: 'whitehouse', count: 1, tier: 0, members: ['WhiteHouse'] }],
  add: async (...a) => (calls.push(['add', ...a]), { added: a[0], existing: [] }),
  setStatus: async (...a) => (calls.push(['setStatus', ...a]), a[0] !== 'ghost'),
  remove: async (...a) => (calls.push(['remove', ...a]), removal),
  replaceList: async (...a) => (calls.push(['replaceList', ...a]), { added: [], joined: a[1], left: [] }),
  deleteList: async (...a) => (calls.push(['deleteList', ...a]), deleted),
};

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';

async function start(token: string | undefined) {
  server = createApp(mockSource, undefined, undefined, store, token, asks).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeAll(() => start(TOKEN));
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  calls = [];
  removal = 'removed';
  deleted = 1;
  created = { id: 7, total: 120, estimateUsd: 0.31 };
  cancelled = 'cancelled';
});

async function send(method: string, path: string, body?: unknown, token: string | null = TOKEN) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('reading', () => {
  it('needs no token', async () => {
    const accounts = await send('GET', '/twitter/accounts', undefined, null);
    expect(accounts.status).toBe(200);
    expect(TwitterAccountList.parse(accounts.body).accounts[0]!.username).toBe('WhiteHouse');
    const lists = await send('GET', '/twitter/lists', undefined, null);
    expect(TwitterListList.parse(lists.body).lists[0]!.members).toEqual(['WhiteHouse']);
  });
});

describe('who may change things', () => {
  const changes: [string, string, unknown][] = [
    ['POST', '/twitter/accounts', { usernames: 'a' }],
    ['PATCH', '/twitter/accounts/a', { status: 'paused' }],
    ['DELETE', '/twitter/accounts/a', undefined],
    ['PUT', '/twitter/lists/econ', { usernames: ['a'] }],
    ['DELETE', '/twitter/lists/econ', undefined],
    ['POST', '/twitter/asks', { filter: 'Is it about oil?', summary: 'What is said?', list: 'econ' }],
    ['DELETE', '/twitter/asks/7', undefined],
  ];

  it.each(changes)('%s %s without a token is refused, and nothing is changed', async (method, path, body) => {
    expect((await send(method, path, body, null)).status).toBe(401);
    expect((await send(method, path, body, 'wrong-secret')).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it.each(changes)('%s %s with the token goes through', async (method, path, body) => {
    expect((await send(method, path, body)).status).toBe(method === 'POST' && path === '/twitter/asks' ? 201 : 200);
    expect(calls).toHaveLength(1);
  });

  it('refuses every change when the server has no token configured', async () => {
    await new Promise((resolve) => server.close(resolve));
    await start(undefined);
    const r = await send('POST', '/twitter/accounts', { usernames: 'a' }, 'anything');
    expect(r.status).toBe(503);
    expect(r.body.error).toContain('API_WRITE_TOKEN');
    expect(calls).toEqual([]);
    await new Promise((resolve) => server.close(resolve));
    await start(TOKEN);
  });
});

describe('POST /twitter/accounts', () => {
  it('reads pasted text, an array, links and @, and reports what it could not read', async () => {
    const r = await send('POST', '/twitter/accounts', { usernames: '@WhiteHouse\nhttps://x.com/SecDef, not valid!', list: 'Signal Boost' });
    expect(r.status).toBe(200);
    expect(TwitterAddResult.parse(r.body)).toEqual({ added: ['WhiteHouse', 'SecDef', 'not'], existing: [], invalid: ['valid!'] });
    expect(calls).toEqual([['add', ['WhiteHouse', 'SecDef', 'not'], 'signal-boost']]);

    calls = [];
    await send('POST', '/twitter/accounts', { usernames: ['a', 'B', 'b'] });
    expect(calls).toEqual([['add', ['a', 'B'], null]]);
  });

  it.each([
    [{ usernames: '' }, 'no usernames'],
    [{ usernames: '!!! ???' }, 'none of these is a username'],
    [{ usernames: 'a', list: '!!!' }, 'cannot be a list name'],
    [{ usernames: 'a', extra: 1 }, 'extra'],
    [{}, 'usernames'],
  ])('rejects %j', async (body, why) => {
    const r = await send('POST', '/twitter/accounts', body);
    expect(r.status).toBe(400);
    expect(r.body.error).toContain(why);
    expect(calls).toEqual([]);
  });

  it('rejects a body that is not JSON', async () => {
    const r = await send('POST', '/twitter/accounts', '{not json');
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('JSON');
  });
});

describe('accounts one by one', () => {
  it('pauses and resumes, and says when there is no such account', async () => {
    expect((await send('PATCH', '/twitter/accounts/WhiteHouse', { status: 'paused' })).body).toEqual({ username: 'WhiteHouse', status: 'paused' });
    expect((await send('PATCH', '/twitter/accounts/ghost', { status: 'active' })).status).toBe(404);
    expect((await send('PATCH', '/twitter/accounts/WhiteHouse', { status: 'not_found' })).status).toBe(400); // only the collector sets that
  });

  it('refuses to remove an account that has tweets, and suggests pausing', async () => {
    removal = { hasTweets: 42 };
    const r = await send('DELETE', '/twitter/accounts/WhiteHouse');
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('42');
    expect(r.body.error).toContain('pause');
    removal = 'unknown';
    expect((await send('DELETE', '/twitter/accounts/ghost')).status).toBe(404);
  });
});

describe('lists', () => {
  it('replaces a list with the usernames given', async () => {
    const r = await send('PUT', '/twitter/lists/econ', { usernames: 'A\nb\na' });
    expect(TwitterReplaceResult.parse(r.body).joined).toEqual(['A', 'b']);
    expect(calls).toEqual([['replaceList', 'econ', ['A', 'b']]]);
  });

  it('can be emptied', async () => {
    expect((await send('PUT', '/twitter/lists/econ', { usernames: [] })).status).toBe(200);
    expect(calls).toEqual([['replaceList', 'econ', []]]);
  });

  it('changes nothing when one username cannot be read', async () => {
    const r = await send('PUT', '/twitter/lists/econ', { usernames: 'a\nb!' });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('Nothing was changed');
    expect(calls).toEqual([]);
  });

  it('wants a clean list name in the address', async () => {
    expect((await send('PUT', '/twitter/lists/Not%20Clean', { usernames: 'a' })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('says when a deleted list did not exist', async () => {
    expect((await send('DELETE', '/twitter/lists/econ')).body).toEqual({ name: 'econ', accounts: 1 });
    deleted = 0;
    expect((await send('DELETE', '/twitter/lists/nope')).status).toBe(404);
  });
});

describe('GET /twitter/tweets', () => {
  it('needs no token, and asks for 100 by default', async () => {
    const r = await send('GET', '/twitter/tweets', undefined, null);
    expect(r.status).toBe(200);
    expect(TwitterTweetList.parse(r.body).tweets[0]!.body).toBe('A statement');
    expect(calls).toEqual([['tweets', { limit: 100 }]]);
  });

  it('passes the list, the account, the times and the limit on', async () => {
    await send('GET', '/twitter/tweets?list=ca_users&user=WhiteHouse&since=2026-10-14T00:00:00Z&before=2026-10-15&limit=20', undefined, null);
    expect(calls).toEqual([['tweets', { list: 'ca_users', user: 'WhiteHouse', since: new Date('2026-10-14T00:00:00Z'), before: new Date('2026-10-15'), limit: 20 }]]);
  });

  it.each([
    ['limit=0', 'limit'],
    ['limit=501', 'limit'],
    ['limit=many', 'limit'],
    ['since=yesterday', 'since'],
    ['list=Not%20Clean', 'not a list name'],
    ['list=', 'not a list name'],
    ['user=bad!', 'not a username'],
  ])('rejects ?%s', async (query, why) => {
    const r = await send('GET', `/twitter/tweets?${query}`, undefined, null);
    expect(r.status).toBe(400);
    expect(r.body.error).toContain(why);
    expect(calls).toEqual([]);
  });
});

describe('asks', () => {
  const body = { filter: 'Is it about oil prices?', summary: 'What is said about oil?', list: 'econ' };

  it('can be read without a token', async () => {
    expect(TwitterAskList.parse((await send('GET', '/twitter/asks', undefined, null)).body).asks[0]!.id).toBe(7);
    expect(TwitterAsk.parse((await send('GET', '/twitter/asks/7', undefined, null)).body).status).toBe('filtering');
    expect((await send('GET', '/twitter/asks/8', undefined, null)).status).toBe(404);
    expect((await send('GET', '/twitter/asks/abc', undefined, null)).status).toBe(400);
  });

  it('makes an ask from a list, with seven days unless told otherwise', async () => {
    const r = await send('POST', '/twitter/asks', body);
    expect(r.status).toBe(201);
    expect(TwitterAskCreated.parse(r.body)).toEqual({ id: 7, total: 120, estimateUsd: 0.31 });
    expect(calls).toEqual([['createAsk', { filterQuestion: 'Is it about oil prices?', summaryQuestion: 'What is said about oil?', list: 'econ', usernames: [], days: 7 }]]);
  });

  it('makes an ask from accounts, read from pasted text', async () => {
    await send('POST', '/twitter/asks', { filter: body.filter, summary: body.summary, usernames: '@Alice, x.com/Bob', days: 30 });
    expect(calls).toEqual([['createAsk', { filterQuestion: body.filter, summaryQuestion: body.summary, list: null, usernames: ['Alice', 'Bob'], days: 30 }]]);
  });

  it.each([
    [{ ...body, filter: 'x' }, 'too short'],
    [{ ...body, summary: ' ' }, 'too short'],
    [{ ...body, days: 0 }, 'days'],
    [{ ...body, days: 31 }, 'days'],
    [{ ...body, list: undefined }, 'either a list or some accounts'],
    [{ ...body, usernames: 'Alice' }, 'either a list or some accounts'],
    [{ ...body, list: 'Not Clean' }, 'not a list name'],
    [{ ...body, list: undefined, usernames: 'bad!' }, 'not usernames'],
    [{ ...body, other: 1 }, 'other'],
  ])('rejects %j', async (b, why) => {
    const r = await send('POST', '/twitter/asks', b);
    expect(r.status).toBe(400);
    expect(r.body.error).toContain(why);
    expect(calls).toEqual([]);
  });

  it('says how many tweets there are when there are too many, and what is wrong with a scope with none', async () => {
    created = { tooMany: 12_345 };
    const many = await send('POST', '/twitter/asks', body);
    expect(many.status).toBe(400);
    expect(many.body.error).toContain('12,345');
    expect(many.body.error).toContain('10,000');
    created = { noScope: 'there is no list called econ' };
    expect((await send('POST', '/twitter/asks', body)).body.error).toBe('there is no list called econ');
  });

  it('cancels an ask, and says when it is unknown or already over', async () => {
    expect((await send('DELETE', '/twitter/asks/7')).body).toEqual({ id: 7, status: 'cancelled' });
    cancelled = 'finished';
    expect((await send('DELETE', '/twitter/asks/7')).status).toBe(409);
    cancelled = 'unknown';
    expect((await send('DELETE', '/twitter/asks/9')).status).toBe(404);
  });
});
