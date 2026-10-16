// The settings store against a real database: what the page's changes do to twitter_accounts, which the collector polls from.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../store/db';
import { resetData } from '../test/db';
import { dbTwitter as store } from './twitter-accounts';

const row = async (username: string) => {
  const [r] = await sql<{ lists: string[]; tier: number; status: string; interval_seconds: number; due: boolean; added_via: string; consecutive_errors: number }[]>`
    SELECT lists, tier, status, interval_seconds, next_poll_at <= now() + interval '5 seconds' AS due, added_via, consecutive_errors
    FROM twitter_accounts WHERE username = ${username}`;
  return r;
};

async function seed(username: string, lists: string[], over: { tier?: number; status?: string; interval?: number; hoursUntilPoll?: number; errors?: number } = {}) {
  await sql`
    INSERT INTO twitter_accounts (username, lists, tier, status, added_via, interval_seconds, next_poll_at, consecutive_errors)
    VALUES (${username}, ${lists}, ${over.tier ?? 2}, ${over.status ?? 'active'}, 'test', ${over.interval ?? 21_600}, now() + make_interval(hours => ${over.hoursUntilPoll ?? 6}), ${over.errors ?? 0})`;
}

beforeEach(resetData);

describe('add', () => {
  it('follows new accounts, due now, in the tier of their list', async () => {
    const r = await store.add(['WhiteHouse', 'someone'], 'signal');
    expect(r).toEqual({ added: ['WhiteHouse', 'someone'], existing: [] });
    expect(await row('WhiteHouse')).toMatchObject({ lists: ['signal'], tier: 0, status: 'active', interval_seconds: 900, due: true, added_via: 'settings' });
    expect(await row('someone')).toMatchObject({ tier: 0 });
  });

  it('starts an account with no list in tier 2', async () => {
    await store.add(['someone'], null);
    expect(await row('someone')).toMatchObject({ lists: [], tier: 2, interval_seconds: 21_600, due: true });
  });

  it('never duplicates an account, whatever the capitalisation, and only gives it the list', async () => {
    await seed('Alice', ['econ'], { tier: 1, interval: 3600 });
    const r = await store.add(['alice', 'Bob'], 'cyber');
    expect(r).toEqual({ added: ['Bob'], existing: ['Alice'] });
    expect((await sql`SELECT 1 FROM twitter_accounts`).length).toBe(2);
    expect((await row('Alice'))!.lists).toEqual(['econ', 'cyber'].sort());
  });
});

describe('two requests that add the same new account at the same moment', () => {
  it('add: one adds it, the others find it there, and nobody gets an error', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => store.add([i % 2 ? 'racer' : 'Racer'], 'signal')));
    expect(results.flatMap((r) => r.added)).toHaveLength(1);
    expect(results.flatMap((r) => r.existing)).toHaveLength(7);
    expect((await sql`SELECT 1 FROM twitter_accounts`).length).toBe(1);
    expect(await row('Racer')).toMatchObject({ lists: ['signal'], tier: 0 });
  });

  it('replaceList: the account ends up in the list once, whoever creates it', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => store.replaceList('econ', ['Racer'])));
    expect((await sql`SELECT 1 FROM twitter_accounts`).length).toBe(1);
    expect(results.flatMap((r) => r.added)).toHaveLength(1);
    expect(await row('Racer')).toMatchObject({ lists: ['econ'], tier: 1 });
  });
});

describe('a list changes how often an account is polled', () => {
  it('moving into signal brings the poll forward, into the tier 0 range', async () => {
    await seed('Alice', [], { tier: 2, interval: 21_600, hoursUntilPoll: 6 });
    await store.add(['Alice'], 'signal');
    expect(await row('Alice')).toMatchObject({ tier: 0, interval_seconds: 1800 }); // 6 h clamped to the tier's 30 min
    const [r] = await sql<{ minutes: number }[]>`SELECT extract(epoch FROM next_poll_at - now())::float / 60 AS minutes FROM twitter_accounts`;
    expect(r!.minutes).toBeLessThanOrEqual(30.1);
  });

  it('leaving signal slows it down: the tier and range change, the next poll stays where it was', async () => {
    await seed('Alice', ['signal'], { tier: 0, interval: 900, hoursUntilPoll: 0 });
    await store.deleteList('signal');
    expect(await row('Alice')).toMatchObject({ lists: [], tier: 2, interval_seconds: 1800 }); // 15 min is below tier 2's 30 min minimum
  });

  it('does not touch a paused account\'s schedule', async () => {
    await seed('Alice', [], { status: 'paused', hoursUntilPoll: 6 });
    await store.add(['Alice'], 'signal');
    expect(await row('Alice')).toMatchObject({ status: 'paused', tier: 0, due: false });
  });
});

describe('replaceList', () => {
  beforeEach(async () => {
    await seed('A', ['signal'], { tier: 0, interval: 900 });
    await seed('B', ['econ', 'signal'], { tier: 0, interval: 900 });
    await seed('C', ['econ'], { tier: 1, interval: 3600 });
    await seed('D', []);
  });

  it('changes only the accounts that entered or left, and follows the new ones', async () => {
    const r = await store.replaceList('signal', ['b', 'C', 'New']);
    expect(r).toEqual({ added: ['New'], joined: ['C'], left: ['A'] });
    expect(await row('A')).toMatchObject({ lists: [], tier: 2 });
    expect(await row('B')).toMatchObject({ lists: ['econ', 'signal'], tier: 0 });
    expect(await row('C')).toMatchObject({ lists: ['econ', 'signal'], tier: 0 });
    expect(await row('D')).toMatchObject({ lists: [], tier: 2, interval_seconds: 21_600 });
    expect(await row('New')).toMatchObject({ lists: ['signal'], tier: 0, due: true });
  });

  it('with no usernames, empties the list and keeps the accounts', async () => {
    const r = await store.replaceList('signal', []);
    expect(r.left.sort()).toEqual(['A', 'B']);
    expect((await sql`SELECT 1 FROM twitter_accounts`).length).toBe(4);
  });

  it('is a no-op the second time', async () => {
    await store.replaceList('signal', ['D']);
    expect(await store.replaceList('signal', ['D'])).toEqual({ added: [], joined: [], left: [] });
  });
});

describe('lists', () => {
  it('names every list with its members, most often checked first', async () => {
    await seed('A', ['signal', 'nuno-following']);
    await seed('b', ['nuno-following']);
    await seed('C', ['econ']);
    expect(await store.lists()).toEqual([
      { name: 'signal', count: 1, tier: 0, members: ['A'] },
      { name: 'econ', count: 1, tier: 1, members: ['C'] },
      { name: 'nuno-following', count: 2, tier: 2, members: ['A', 'b'] },
    ]);
  });

  it('deleteList says how many accounts lost the name', async () => {
    await seed('A', ['econ']);
    await seed('B', ['econ', 'cyber']);
    expect(await store.deleteList('econ')).toBe(2);
    expect(await store.deleteList('econ')).toBe(0);
    expect((await row('B'))!.lists).toEqual(['cyber']);
  });
});

describe('setStatus', () => {
  it('pauses, and resuming a not_found account brings it back to be polled now', async () => {
    await seed('A', [], { status: 'not_found', errors: 2, hoursUntilPoll: 20 });
    expect(await store.setStatus('a', 'active')).toBe(true);
    expect(await row('A')).toMatchObject({ status: 'active', due: true, consecutive_errors: 0 });
    expect(await store.setStatus('A', 'paused')).toBe(true);
    expect((await row('A'))!.status).toBe('paused');
    expect(await store.setStatus('ghost', 'paused')).toBe(false);
  });

  it('resuming an account that is active does not move its next poll', async () => {
    await seed('A', [], { hoursUntilPoll: 5 });
    await store.setStatus('A', 'active');
    expect((await row('A'))!.due).toBe(false);
  });
});

describe('remove', () => {
  it('deletes an account that has no tweets, and refuses one that has', async () => {
    await seed('Typo', []);
    await seed('Real', []);
    const [real] = await sql<{ id: number }[]>`SELECT id::int FROM twitter_accounts WHERE username = 'Real'`;
    await sql`
      INSERT INTO tweets (external_id, author, body, published_at, account_id, timeline_username, is_retweet)
      VALUES ('1', 'Real', 'a tweet with enough words in it', now(), ${real!.id}, 'Real', false)`;
    expect(await store.remove('typo')).toBe('removed');
    expect(await row('Typo')).toBeUndefined();
    expect(await store.remove('Real')).toEqual({ hasTweets: 1 });
    expect(await row('Real')).toBeDefined();
    expect(await store.remove('ghost')).toBe('unknown');
  });
});

describe('tweets', () => {
  async function tweet(username: string, id: string, at: string, over: { retweet?: boolean; author?: string; body?: string } = {}) {
    const [a] = await sql<{ id: number }[]>`SELECT id::int FROM twitter_accounts WHERE username = ${username}`;
    await sql`
      INSERT INTO tweets (external_id, author, body, url, published_at, account_id, timeline_username, is_retweet, lang)
      VALUES (${id}, ${over.author ?? username}, ${over.body ?? `tweet ${id}`}, ${`https://x.com/${username}/status/${id}`}, ${at}, ${a!.id}, ${username}, ${over.retweet ?? false}, 'en')`;
  }

  beforeEach(async () => {
    await seed('Alice', ['signal']);
    await seed('Bob', ['econ']);
    await tweet('Alice', '1', '2026-10-15 08:00:00+00');
    await tweet('Bob', '2', '2026-10-15 09:00:00+00');
    await tweet('Alice', '3', '2026-10-15 10:00:00+00', { retweet: true, author: 'Carol', body: 'the original text' });
    await tweet('Bob', '4', '2026-10-15 10:00:00+00'); // the same second as 3
  });

  it('gives the newest first, with who wrote a retweet and who retweeted it', async () => {
    const all = await store.tweets({ limit: 10 });
    expect(all.map((t) => t.id)).toEqual(['4', '3', '2', '1']); // the tie is broken by the row id, newest row first
    expect(all[1]).toMatchObject({ account: 'Alice', author: 'Carol', body: 'the original text', isRetweet: true, publishedAt: '2026-10-15T10:00:00.000Z' });
  });

  it('narrows by list, by account (whatever the capitalisation) and by time', async () => {
    expect((await store.tweets({ limit: 10, list: 'signal' })).map((t) => t.id)).toEqual(['3', '1']);
    expect((await store.tweets({ limit: 10, user: 'bob' })).map((t) => t.id)).toEqual(['4', '2']);
    expect((await store.tweets({ limit: 10, since: new Date('2026-10-15T09:00:00Z') })).map((t) => t.id)).toEqual(['4', '3', '2']);
    expect((await store.tweets({ limit: 10, list: 'econ', user: 'Alice' }))).toEqual([]);
  });

  it('pages with before, which is inclusive: the page after repeats the tweets of that second', async () => {
    expect((await store.tweets({ limit: 2 })).map((t) => t.id)).toEqual(['4', '3']);
    expect((await store.tweets({ limit: 2, before: new Date('2026-10-15T10:00:00Z') })).map((t) => t.id)).toEqual(['4', '3']); // the same second
    expect((await store.tweets({ limit: 10, before: new Date('2026-10-15T09:59:59Z') })).map((t) => t.id)).toEqual(['2', '1']);
  });

  it('stops at the limit', async () => {
    expect(await store.tweets({ limit: 1 })).toHaveLength(1);
  });
});
