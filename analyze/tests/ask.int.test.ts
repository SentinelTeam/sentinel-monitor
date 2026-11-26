// An ask from the API's side (create) to the worker's (asksOnce), on a real database and the fake model.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAsks, type NewAsk } from '../../api/twitter/asks-store';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { calls, fake, resetFake } from '../../test/fake-llm';
import { ASK } from '../config';
import { LlmError } from '../lib/llm-error';
import { asksOnce } from '../steps/ask';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

let nextId = 1000;
async function account(username: string, lists: string[]): Promise<number> {
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO twitter_accounts (username, lists, added_via, interval_seconds, next_poll_at) VALUES (${username}, ${lists}, 'test', 3600, now()) RETURNING id::int`;
  return a!.id;
}
async function tweet(
  accountId: number,
  username: string,
  text: string,
  over: { hoursAgo?: number; original?: string } = {},
) {
  const id = String(nextId++);
  await sql`
    INSERT INTO tweets (external_id, url, author, body, published_at, account_id, timeline_username, is_retweet, retweeted_external_id, lang)
    VALUES (${id}, ${`https://x.com/${username}/status/${id}`}, ${username}, ${text}, now() - make_interval(hours => ${over.hoursAgo ?? 1}), ${accountId}, ${username}, ${over.original !== undefined}, ${over.original ?? null}, 'en')`;
}
const ask = (over: Partial<NewAsk> = {}): NewAsk => ({
  filterQuestion: 'Is this about oil prices?',
  summaryQuestion: 'What is said about oil?',
  list: 'econ',
  usernames: [],
  days: 7,
  ...over,
});
const made = async (over: Partial<NewAsk> = {}) => {
  const r = await dbAsks.create(ask(over));
  if (!('id' in r)) throw new Error(`not made: ${JSON.stringify(r)}`);
  return r;
};
const row = async (id: number) =>
  (
    await sql`SELECT status, total, processed, passed, attempts, error, lease_owner, cost_usd::float AS cost, result FROM ask_jobs WHERE id = ${id}`
  )[0]!;
async function runToEnd(owner = 'w1', max = 20) {
  for (let i = 0; i < max; i++) if (!(await asksOnce(owner))) return;
}

describe('making an ask', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
    const a = await account('Alice', ['econ']);
    const b = await account('Bob', ['econ']);
    const c = await account('Carol', ['other']);
    await tweet(a, 'Alice', 'Oil rises 5% today');
    await tweet(a, 'Alice', 'Lunch was good');
    await tweet(b, 'Bob', 'RT: Oil rises 5% today', { original: '555' }); // two copies of one original
    await tweet(a, 'Alice', 'Oil rises 5% today', { original: '555' });
    await tweet(a, 'Alice', 'Old news about oil', { hoursAgo: 24 * 10 }); // outside the 7 days
    await tweet(c, 'Carol', 'Not in the list');
  });

  it('chooses the distinct tweets of the list in the window, a retweeted original once', async () => {
    const r = await made();
    expect(r.total).toBe(3); // oil, lunch, and the original 555 once
    expect(r.estimateUsd).toBeGreaterThan(0.12);
    expect(await row(r.id)).toMatchObject({ status: 'queued', total: 3, processed: 0, passed: 0 });
    expect((await sql`SELECT count(*)::int AS n FROM ask_items WHERE ask_id = ${r.id} AND pass IS NULL`)[0]!.n).toBe(3);
  });

  it('can take accounts instead of a list, and a longer window', async () => {
    expect((await made({ list: null, usernames: ['carol'] })).total).toBe(1);
    expect((await made({ days: 30 })).total).toBe(4);
  });

  it('refuses a scope with more tweets than the limit, and says how many', async () => {
    const was = ASK.maxTweets;
    ASK.maxTweets = 2;
    try {
      expect(await dbAsks.create(ask())).toEqual({ tooMany: 3 });
      expect((await sql`SELECT 1 FROM ask_jobs`).length).toBe(0);
    } finally {
      ASK.maxTweets = was;
    }
  });

  it('says what is wrong with a scope that has nothing', async () => {
    expect(await dbAsks.create(ask({ list: 'nope' }))).toEqual({ noScope: 'there is no list called nope' });
    expect(await dbAsks.create(ask({ list: null, usernames: ['ghost'] }))).toEqual({
      noScope: 'none of these accounts is followed',
    });
  });
});

describe('the worker', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
    const a = await account('Alice', ['econ']);
    await tweet(a, 'Alice', 'Oil rises 5% today');
    await tweet(a, 'Alice', 'Lunch was good');
    await tweet(a, 'Alice', 'Oil falls on Tuesday');
  });

  it('judges the tweets, writes the answer with its sources, and records what it cost', async () => {
    fake.askPass = (text) => /oil/i.test(text);
    const { id } = await made();
    await runToEnd();
    const r = await row(id);
    expect(r).toMatchObject({ status: 'done', total: 3, processed: 3, passed: 2, attempts: 0, lease_owner: null });
    const result = r.result as {
      summary: string;
      used: number;
      passed: number;
      sources: { key: string; account: string; url: string }[];
    };
    expect(result.used).toBe(2);
    expect(result.summary).not.toContain('t999999'); // a citation of a tweet it was not shown is taken out
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ account: 'Alice' });
    expect(result.sources[0]!.url).toMatch(/^https:\/\/x\.com\/Alice\/status\//);
    expect(calls.ask_filter).toBe(1); // 3 tweets: one batch
    expect(calls.ask_summary).toBe(1);
    expect(r.cost).toBeCloseTo(0.002); // 2 calls of 0.001
    expect((await sql`SELECT count(*)::int AS n FROM llm_spend WHERE stage = 'ask'`)[0]!.n).toBe(2);
    expect(await asksOnce('w1')).toBe(0); // nothing left
  });

  it('answers without a model call when nothing passed', async () => {
    fake.askPass = () => false;
    const { id } = await made();
    await runToEnd();
    expect(await row(id)).toMatchObject({ status: 'done', passed: 0 });
    expect(calls.ask_summary).toBeUndefined();
  });

  it('does not count a provider failure against the ask, and goes on after it', async () => {
    const { id } = await made();
    fake.failures = [new LlmError('provider down', 'provider')];
    await expect(asksOnce('w1')).rejects.toThrow('provider down');
    expect(await row(id)).toMatchObject({ status: 'filtering', attempts: 0, lease_owner: null, processed: 0 });
    await runToEnd();
    expect((await row(id)).status).toBe('done');
  });

  it('fails the ask after three bad answers in a row, and keeps the error', async () => {
    const { id } = await made();
    fake.failures = [1, 2, 3].map(() => new LlmError('not JSON', 'answer'));
    for (let i = 0; i < 3; i++) await asksOnce('w1');
    expect(await row(id)).toMatchObject({ status: 'failed', attempts: 3, error: 'not JSON' });
    expect(await asksOnce('w1')).toBe(0); // a failed ask is left alone
  });

  it('resumes where a dead worker stopped, without judging a tweet twice', async () => {
    const { id } = await made();
    const [first] = await sql<
      { tweet_id: string }[]
    >`SELECT tweet_id::text FROM ask_items WHERE ask_id = ${id} ORDER BY tweet_id LIMIT 1`;
    await sql`UPDATE ask_items SET pass = true, reason = 'earlier' WHERE ask_id = ${id} AND tweet_id = ${first!.tweet_id}`;
    await sql`UPDATE ask_jobs SET status = 'filtering', lease_owner = 'dead', lease_expires_at = now() - interval '1 minute' WHERE id = ${id}`;
    await runToEnd('w2');
    expect((await row(id)).status).toBe('done');
    const [kept] = await sql`SELECT reason FROM ask_items WHERE ask_id = ${id} AND tweet_id = ${first!.tweet_id}`;
    expect(kept!.reason).toBe('earlier'); // not judged again
  });

  it('leaves an ask alone while another worker holds its lease', async () => {
    const { id } = await made();
    await sql`UPDATE ask_jobs SET lease_owner = 'other', lease_expires_at = now() + interval '3 minutes' WHERE id = ${id}`;
    expect(await asksOnce('w1')).toBe(0);
    expect(calls.ask_filter).toBeUndefined();
  });

  it('does not touch a cancelled ask', async () => {
    const { id } = await made();
    expect(await dbAsks.cancel(id)).toBe('cancelled');
    expect(await asksOnce('w1')).toBe(0);
    expect(await dbAsks.cancel(id)).toBe('finished');
    expect(await dbAsks.cancel(99999)).toBe('unknown');
    expect(calls.ask_filter).toBeUndefined();
  });

  it("waits while today's budget is used up", async () => {
    const { id } = await made();
    await sql`INSERT INTO llm_spend (stage, model, cost_usd) VALUES ('stage1', 'm', 5)`;
    expect(await asksOnce('w1', 1)).toBe(0);
    expect((await row(id)).status).toBe('queued');
    expect(await asksOnce('w1', 10)).toBeGreaterThan(0);
  });

  it('shows the tweets that passed, newest first, with the reason', async () => {
    fake.askPass = (text) => /oil/i.test(text);
    const { id } = await made();
    await runToEnd();
    const got = await dbAsks.get(id);
    expect(got!.matches.map((m) => m.body)).toHaveLength(2);
    expect(got!.matches[0]).toMatchObject({ account: 'Alice', reason: 'test' });
    expect((await dbAsks.list(10)).map((a) => a.id)).toEqual([id]);
  });
});
