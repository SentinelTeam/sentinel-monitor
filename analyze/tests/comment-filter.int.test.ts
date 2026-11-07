// Stage 1 with the live filter in front of it, on a real database and a fake endpoint.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedRedditThread } from '../../test/analysis';
import { calls, resetFake } from '../../test/fake-llm';
import { COMMENT_FILTER } from '../config';
import { endpoint } from '../lib/comment-filter';
import { stage1Once } from '../steps/stage1';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const original = { ...COMMENT_FILTER };
const realScore = endpoint.score;
const long =
  'The ministry confirmed the strike on the depot and said that repairs would take several weeks, adding casualty figures.';

const row = async (id: number) =>
  (await sql`SELECT state, skip_reason, lease_owner FROM analyzable_items WHERE id = ${id}`)[0]!;
const scored = async () =>
  await sql<{ item_id: number; score: number }[]>`SELECT item_id::int, score FROM filter_scores ORDER BY item_id`;

describe('stage 1 with the live comment filter', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
    Object.assign(COMMENT_FILTER, original, { enabled: true, cut: 0.01, auditEvery: 0 });
  });
  afterEach(() => {
    Object.assign(COMMENT_FILTER, original);
    endpoint.score = realScore;
  });

  it('skips the comment scoring below the cut, asks the other, and keeps both scores', async () => {
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: long }, { text: long + ' More.' }],
    });
    const seen: { post_state: string | null }[] = [];
    endpoint.score = async (rows) => {
      seen.push(...rows);
      return rows.map((r) => (r.id === t.commentQueueIds[0] ? 0.001 : 0.9));
    };
    expect(await stage1Once('w1')).toBe(2);
    expect(await row(t.commentQueueIds[0]!)).toMatchObject({
      state: 'skipped',
      skip_reason: 'filter-low',
      lease_owner: null,
    });
    expect(await row(t.commentQueueIds[1]!)).toMatchObject({ state: 'pending_2', skip_reason: null });
    expect(seen.every((r) => r.post_state === 'rejected_1')).toBe(true); // the post's verdict goes to the model
    expect(await scored()).toEqual([
      { item_id: t.commentQueueIds[0], score: 0.001 },
      { item_id: t.commentQueueIds[1], score: 0.9 },
    ]);
    expect(calls.triage_labels).toBe(1);
  });

  it('makes no model call when every comment is skipped', async () => {
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }, { text: long + ' Two.' }] });
    endpoint.score = async (rows) => rows.map(() => 0.0001);
    await stage1Once('w1');
    expect(
      await sql`SELECT state, count(*)::int AS n FROM analyzable_items WHERE kind = 'reddit_comment' GROUP BY 1`,
    ).toEqual([{ state: 'skipped', n: 2 }]);
    expect(calls.triage_labels ?? 0).toBe(0);
  });

  it('fails open: an endpoint that throws asks every comment and saves no score', async () => {
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }, { text: long + ' Two.' }] });
    endpoint.score = async () => Promise.reject(new Error('modal is down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await stage1Once('w1');
    expect((await sql`SELECT state FROM analyzable_items WHERE kind = 'reddit_comment'`).map((r) => r.state)).toEqual([
      'pending_2',
      'pending_2',
    ]);
    expect(await scored()).toEqual([]);
  });

  it('does not score a comment whose post has no verdict yet, or was ruled out', async () => {
    await seedRedditThread({ comments: [{ text: long }] });
    await seedRedditThread({ postState: 'skipped', comments: [{ text: long }] });
    endpoint.score = async () => Promise.reject(new Error('must not be called'));
    await stage1Once('w1');
    expect(await scored()).toEqual([]);
    expect(
      (await sql`SELECT state FROM analyzable_items WHERE kind = 'reddit_comment'`).every(
        (r) => r.state === 'pending_2',
      ),
    ).toBe(true);
  });

  it('asks anyway about every auditEvery-th comment it would skip, and scores it', async () => {
    COMMENT_FILTER.auditEvery = 2;
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [{ text: long }, { text: long + ' 2' }, { text: long + ' 3' }, { text: long + ' 4' }],
    });
    endpoint.score = async (rows) => rows.map(() => 0.0001);
    await stage1Once('w1');
    for (const id of t.commentQueueIds)
      expect(await row(id)).toMatchObject(
        id % 2 === 0 ? { state: 'pending_2' } : { state: 'skipped', skip_reason: 'filter-low' },
      );
    expect((await scored()).length).toBe(4);
  });

  it('is off when disabled: no endpoint call, every comment asked', async () => {
    COMMENT_FILTER.enabled = false;
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: long }] });
    endpoint.score = async () => Promise.reject(new Error('must not be called'));
    await stage1Once('w1');
    expect((await sql`SELECT state FROM analyzable_items WHERE kind = 'reddit_comment'`)[0]!.state).toBe('pending_2');
  });

  it('a comment skipped by the short rule is not scored', async () => {
    await seedRedditThread({ postState: 'rejected_1', comments: [{ text: 'lol' }] });
    endpoint.score = async () => Promise.reject(new Error('must not be called'));
    await stage1Once('w1');
    expect((await sql`SELECT skip_reason FROM analyzable_items WHERE kind = 'reddit_comment'`)[0]!.skip_reason).toBe(
      'post-rejected-short',
    );
  });
});
