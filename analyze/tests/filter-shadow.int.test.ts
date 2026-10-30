// The shadow-mode worker's slice (analyze/steps/filter-shadow.ts), on a real database and a fake endpoint.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { seedRedditThread } from '../../test/analysis';
import { resetData } from '../../test/db';
import { FILTER_SHADOW } from '../config';
import { filterShadowOnce, scoreRemote } from '../steps/filter-shadow';

const scoresOf = () =>
  sql<{ item_id: number; score: number }[]>`SELECT item_id::int, score FROM filter_scores ORDER BY item_id`;

describe('filterShadowOnce', () => {
  beforeEach(resetData);

  it('scores only the comments stage 1 judged in the last day, newest first, with the post title and verdict', async () => {
    const t = await seedRedditThread({
      postState: 'rejected_1',
      comments: [
        { text: 'rejected', state: 'rejected_1' },
        { text: 'passed', state: 'ready' },
        { text: 'waiting', state: 'pending_1' },
        { text: 'skipped', state: 'skipped' },
        { text: 'too old', state: 'rejected_1' },
      ],
    });
    await sql`UPDATE analyzable_items SET enqueued_at = now() - interval '30 hours' WHERE id = ${t.commentQueueIds[4]!}`;
    const seen: { post_title: string | null; post_state: string | null; comment: string }[][] = [];
    const n = await filterShadowOnce(async (rows) => {
      seen.push(rows);
      return rows.map(() => 0.25);
    });
    expect(n).toBe(2);
    expect(seen[0]!.map((r) => r.comment)).toEqual(['passed', 'rejected']); // newest (highest id) first
    expect(seen[0]![0]).toMatchObject({
      post_state: 'rejected_1',
      post_title: expect.stringContaining('A post about'),
    });
    expect((await scoresOf()).map((r) => r.item_id)).toEqual([t.commentQueueIds[0]!, t.commentQueueIds[1]!]);
    // Scored once: the next slice has nothing to do and does not call the endpoint.
    expect(await filterShadowOnce(async () => Promise.reject(new Error('must not be called')))).toBe(0);
  });

  it('a failing endpoint saves nothing and the same comments are tried again', async () => {
    await seedRedditThread({ postState: 'pending_2', comments: [{ text: 'x', state: 'rejected_1' }] });
    await expect(filterShadowOnce(async () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await scoresOf()).toEqual([]);
    expect(await filterShadowOnce(async (rows) => rows.map(() => 0.5))).toBe(1);
  });

  it('stops at the daily cap', async () => {
    await seedRedditThread({
      postState: 'ready',
      comments: [
        { text: 'a', state: 'rejected_1' },
        { text: 'b', state: 'rejected_1' },
        { text: 'c', state: 'rejected_1' },
      ],
    });
    const was = FILTER_SHADOW.perDay;
    (FILTER_SHADOW as { perDay: number }).perDay = 2;
    try {
      expect(await filterShadowOnce(async (rows) => rows.map(() => 0.1))).toBe(2);
      expect(await filterShadowOnce(async (rows) => rows.map(() => 0.1))).toBe(0);
    } finally {
      (FILTER_SHADOW as { perDay: number }).perDay = was;
    }
  });
});

describe('scoreRemote', () => {
  const row = { id: 1, post_title: 'T', post_state: 'rejected_1', comment: 'c' };
  const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
  afterEach(() => vi.unstubAllGlobals());

  it('sends the key and the fields, and returns the scores', async () => {
    const f = answer(200, { model: FILTER_SHADOW.model, scores: [0.3] });
    vi.stubGlobal('fetch', f);
    expect(await scoreRemote([row])).toEqual([0.3]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.endsWith('/score')).toBe(true);
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${FILTER_SHADOW.key}`);
    expect(JSON.parse(init.body as string)).toEqual({
      items: [{ post_title: 'T', post_state: 'rejected_1', comment: 'c' }],
    });
  });

  it.each([
    ['an error status', 401, { detail: 'bad key' }],
    ['another model', 200, { model: 'sentinel_v3', scores: [0.3] }],
    ['a different number of scores', 200, { model: 'sentinel_v2', scores: [0.3, 0.4] }],
    ['a score outside [0, 1]', 200, { model: 'sentinel_v2', scores: [1.5] }],
  ])('refuses %s', async (_name, status, body) => {
    vi.stubGlobal('fetch', answer(status, body));
    await expect(scoreRemote([row])).rejects.toThrow();
  });
});
