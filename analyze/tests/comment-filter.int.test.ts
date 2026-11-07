// The filter in front of stage 1, live, on a real database and a fake endpoint: the scorer (analyze/steps/filter-live.ts) and the gate in stage 1's claim.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedRedditThread } from '../../test/analysis';
import { calls, resetFake } from '../../test/fake-llm';
import { COMMENT_FILTER } from '../config';
import { filterLiveOnce } from '../steps/filter-live';
import { stage1Once } from '../steps/stage1';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const original = { ...COMMENT_FILTER };
const long =
  'The ministry confirmed the strike on the depot and said that repairs would take several weeks, adding casualty figures.';

const row = async (id: number) =>
  (await sql`SELECT state, skip_reason, lease_owner FROM analyzable_items WHERE id = ${id}`)[0]!;
const scored = () =>
  sql<{ item_id: number; score: number }[]>`SELECT item_id::int, score FROM filter_scores ORDER BY item_id`;
const commentStates = async () =>
  (await sql`SELECT state FROM analyzable_items WHERE kind = 'reddit_comment' ORDER BY id`).map(
    (r) => r.state as string,
  );

describe('the live comment filter: the scorer', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
    Object.assign(COMMENT_FILTER, original, { enabled: true, cut: 0.01, auditEvery: 0, perDay: 1000 });
  });
  afterEach(() => void Object.assign(COMMENT_FILTER, original));

  it('scores the waiting comments in one request, with the post title and verdict, and skips the ones below the cut', async () => {
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: long }, { text: long + ' More.' }],
    });
    const seen: { post_title: string | null; post_state: string | null }[][] = [];
    const n = await filterLiveOnce(async (rows) => {
      seen.push(rows);
      return rows.map((r) => (r.id === t.commentQueueIds[0] ? 0.001 : 0.9));
    });
    expect(n).toBe(2);
    expect(seen).toHaveLength(1); // one request for both
    expect(seen[0]![0]).toMatchObject({
      post_state: 'rejected_1',
      post_title: expect.stringContaining('A post about'),
    });
    expect(await row(t.commentQueueIds[0]!)).toMatchObject({ state: 'skipped', skip_reason: 'filter-low' });
    expect(await row(t.commentQueueIds[1]!)).toMatchObject({ state: 'pending_1', skip_reason: null });
    expect((await scored()).map((r) => r.item_id)).toEqual(t.commentQueueIds);
    expect(await filterLiveOnce(async () => Promise.reject(new Error('must not be called')))).toBe(0); // scored once
  });

  it('does not score a comment whose post has no verdict, is waiting or was ruled out; nor a comment already judged', async () => {
    await seedRedditThread({ comments: [{ text: long }] });
    await seedRedditThread({ postState: 'pending_1', comments: [{ text: long }] });
    await seedRedditThread({ postState: 'skipped', comments: [{ text: long }] });
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long, state: 'rejected_1' }] });
    expect(await filterLiveOnce(async () => Promise.reject(new Error('must not be called')))).toBe(0);
  });

  it('does not score a comment older than the age limit (stage 1 skips those)', async () => {
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long, ageHours: 30 }] });
    expect(await filterLiveOnce(async () => Promise.reject(new Error('must not be called')))).toBe(0);
  });

  it('leaves every auditEvery-th comment it would skip for stage 1, and scores it', async () => {
    COMMENT_FILTER.auditEvery = 2;
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: long }, { text: long + ' 2' }, { text: long + ' 3' }, { text: long + ' 4' }],
    });
    await filterLiveOnce(async (rows) => rows.map(() => 0.0001));
    for (const id of t.commentQueueIds)
      expect(await row(id)).toMatchObject(
        id % 2 === 0 ? { state: 'pending_1' } : { state: 'skipped', skip_reason: 'filter-low' },
      );
    expect((await scored()).length).toBe(4);
  });

  it('does not skip a comment a stage 1 worker holds', async () => {
    const t = await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }] });
    await sql`UPDATE analyzable_items SET lease_owner = 'w9', lease_expires_at = now() + interval '5 minutes' WHERE id = ${t.commentQueueIds[0]!}`;
    await filterLiveOnce(async (rows) => rows.map(() => 0.0001));
    expect(await row(t.commentQueueIds[0]!)).toMatchObject({ state: 'pending_1', lease_owner: 'w9' });
  });

  it('a failing endpoint saves and skips nothing, and the same comments are tried again', async () => {
    const t = await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }] });
    await expect(filterLiveOnce(async () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await scored()).toEqual([]);
    expect(await row(t.commentQueueIds[0]!)).toMatchObject({ state: 'pending_1' });
    expect(await filterLiveOnce(async (rows) => rows.map(() => 0.5))).toBe(1);
  });

  it('stops at the daily cap', async () => {
    COMMENT_FILTER.perDay = 2;
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] });
    expect(await filterLiveOnce(async (rows) => rows.map(() => 0.5))).toBe(2);
    expect(await filterLiveOnce(async (rows) => rows.map(() => 0.5))).toBe(0);
  });
});

describe('the live comment filter: stage 1 waits for the score', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
    Object.assign(COMMENT_FILTER, original, { enabled: true, holdMinutes: 120 });
  });
  afterEach(() => void Object.assign(COMMENT_FILTER, original));

  it('does not take a comment of a Reddit post that has no score', async () => {
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }] });
    expect(await stage1Once('w1')).toBe(0);
    expect(calls.triage_labels ?? 0).toBe(0);
    expect(await commentStates()).toEqual(['pending_1']);
  });

  it('takes the scored ones and leaves the unscored', async () => {
    const t = await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }, { text: long + ' more' }] });
    await sql`INSERT INTO filter_scores (item_id, model, score) VALUES (${t.commentQueueIds[0]!}, 'sentinel_v2', 0.5)`;
    expect(await stage1Once('w1')).toBe(1);
    expect(await commentStates()).toEqual(['pending_2', 'pending_1']);
  });

  it('takes a comment that has waited past the hold (fail open: Modal or the worker is down)', async () => {
    const t = await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }] });
    await sql`UPDATE analyzable_items SET enqueued_at = now() - interval '3 hours' WHERE id = ${t.commentQueueIds[0]!}`;
    expect(await stage1Once('w1')).toBe(1);
    expect(await commentStates()).toEqual(['pending_2']);
  });

  it('holds back only Reddit comments: a post is taken as ever', async () => {
    await seedRedditThread({ comments: [] }); // a post with no queue row is no item
    await sql`INSERT INTO analyzable_items (kind, reddit_post_id, state) SELECT 'reddit_post', id, 'pending_1' FROM reddit_posts LIMIT 1`;
    expect(await stage1Once('w1')).toBe(1);
  });

  it('holds nothing back when the filter is off', async () => {
    COMMENT_FILTER.enabled = false;
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }] });
    expect(await stage1Once('w1')).toBe(1);
  });
});
