// The usage of each kind: how the cost of a stage is split, the per-kept figure, and GET /analysis-settings/usage.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analysisUsage, type UsageRow } from './analysis-usage';
import { createApp } from './app';
import type { Authenticate } from './auth/access';
import { AnalysisUsage } from './contract';
import { mockSource } from './mock/source';

const rows: UsageRow[] = [
  { kind: 'reddit_post', judged1: 300, passed1: 100, judged2: 100, passed2: 4, chars2: 300_000 },
  { kind: 'news_article', judged1: 100, passed1: 60, judged2: 60, passed2: 30, chars2: 100_000 },
  { kind: 'tweet', judged1: 600, passed1: 20, judged2: 0, passed2: 0, chars2: 0 },
];
const spend = { stage1: { today: 0, week: 10 }, stage2: { today: 0, week: 40 } };

describe('analysisUsage', () => {
  const u = analysisUsage(rows, spend);
  const by = (k: string) => u.kinds.find((x) => x.kind === k)!;

  it('splits stage 1 by the items judged and stage 2 by the text read, and adds the two', () => {
    // reddit: 10 * 300/1000 + 40 * 300/400 = 3 + 30
    expect(by('reddit_post').estimateUsd).toBeCloseTo(33);
    // news: 10 * 100/1000 + 40 * 100/400 = 1 + 10
    expect(by('news_article').estimateUsd).toBeCloseTo(11);
    // tweets: stage 1 only: 10 * 600/1000
    expect(by('tweet').estimateUsd).toBeCloseTo(6);
  });

  it('gives what the estimates add up to as the cost of the two stages', () => {
    expect(u.kinds.reduce((n, k) => n + k.estimateUsd, 0)).toBeCloseTo(50);
  });

  it('gives the cost of a kept item, and none when nothing was kept', () => {
    expect(by('reddit_post').perKeptUsd).toBeCloseTo(33 / 4);
    expect(by('news_article').perKeptUsd).toBeCloseTo(11 / 30);
    expect(by('tweet').perKeptUsd).toBeNull();
  });

  it('lists the kinds in the order the pipeline works on them (news first), the rest last', () => {
    expect(u.kinds.map((k) => k.kind)).toEqual(['news_article', 'tweet', 'reddit_post']);
  });

  it('falls back to the items judged when no text length was recorded, and to zero with no data at all', () => {
    const old = analysisUsage([{ kind: 'tweet', judged1: 10, passed1: 5, judged2: 5, passed2: 1, chars2: 0 }], spend);
    expect(old.kinds[0]?.estimateUsd).toBeCloseTo(50);
    expect(analysisUsage([], spend).kinds).toEqual([]);
  });
});

const authenticate: Authenticate = async (h) => {
  const who = h.get('x-test-user');
  return who === 'admin' || who === 'analyst' ? { email: `${who}@example.org`, name: who, role: who } : null;
};
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let base = '';
beforeAll(async () => {
  server = createApp(mockSource, {
    authenticate,
    usage: async () => ({ rows, at: '2026-10-28T15:00:00.000Z' }),
    spend: async () => spend,
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
const get = (who?: string) => fetch(`${base}/analysis-settings/usage`, { headers: who ? { 'x-test-user': who } : {} });

describe('GET /analysis-settings/usage', () => {
  it('gives an administrator the kinds, in the contract', async () => {
    const res = await get('admin');
    expect(res.status).toBe(200);
    expect(AnalysisUsage.parse(await res.json())).toMatchObject({ days: 7, at: '2026-10-28T15:00:00.000Z' });
  });
  it('refuses everyone else', async () => {
    expect((await get('analyst')).status).toBe(403);
    expect((await get()).status).toBe(401);
  });
});
