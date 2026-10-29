// The one-off cleanup of old comments that wait for stage 1.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedRedditThread } from '../../test/analysis';
import { expireStaleComments } from '../lib/expire';

const stateOf = async (id: number) => (await sql`SELECT state, skip_reason FROM analyzable_items WHERE id = ${id}`)[0]!;

describe('expireStaleComments', () => {
  beforeEach(resetData);

  const seed = () =>
    seedRedditThread({
      postState: 'rejected_1',
      comments: [
        { text: 'old one', ageHours: 30 },
        { text: 'old one, held by a worker', ageHours: 30, leased: true },
        { text: 'young one', ageHours: 2 },
        { text: 'old one, already done', ageHours: 30, state: 'rejected_1' },
      ],
    });

  it('a dry run only counts', async () => {
    const t = await seed();
    const r = await expireStaleComments({ hours: 24, apply: false });
    expect(r).toMatchObject({ candidates: 1, skipped: 0 });
    expect((await stateOf(t.commentQueueIds[0]!)).state).toBe('pending_1');
  });

  it('skips the old waiting comments, and only those', async () => {
    const t = await seed();
    const r = await expireStaleComments({ hours: 24, apply: true });
    expect(r).toMatchObject({ candidates: 1, skipped: 1 });
    expect(await stateOf(t.commentQueueIds[0]!)).toMatchObject({ state: 'skipped', skip_reason: 'stale-comment' });
    expect((await stateOf(t.commentQueueIds[1]!)).state).toBe('pending_1'); // a worker holds it
    expect((await stateOf(t.commentQueueIds[2]!)).state).toBe('pending_1'); // young
    expect((await stateOf(t.commentQueueIds[3]!)).state).toBe('rejected_1'); // already judged: not touched
    expect((await stateOf(t.postQueueId!)).state).toBe('rejected_1'); // only comments
  });

  it('goes through several chunks, and a second run finds nothing', async () => {
    await seedRedditThread({
      postState: 'rejected_1',
      comments: Array.from({ length: 7 }, (_, i) => ({ text: `old ${i}`, ageHours: 48 })),
    });
    const r = await expireStaleComments({ hours: 24, apply: true, chunk: 3, pauseMs: 0 });
    expect(r).toMatchObject({ candidates: 7, skipped: 7 });
    expect(await expireStaleComments({ hours: 24, apply: true })).toMatchObject({ candidates: 0, skipped: 0 });
  });

  it('can be undone by its reason', async () => {
    const t = await seed();
    await expireStaleComments({ hours: 24, apply: true });
    await sql`UPDATE analyzable_items SET state = 'pending_1', skip_reason = NULL WHERE skip_reason = 'stale-comment'`;
    expect((await stateOf(t.commentQueueIds[0]!)).state).toBe('pending_1');
  });

  it('refuses a limit that is not above 0', async () => {
    await expect(expireStaleComments({ hours: 0, apply: true })).rejects.toThrow();
  });
});
