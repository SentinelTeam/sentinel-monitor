import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedChanThread, seedQueue } from '../../test/analysis';
import { badAnswer, nextKind, claim, finishStage1, finishStage2, QUEUE, release, takeLease } from '../lib/queue';

const row = async (id: number) => (await sql`SELECT * FROM analyzable_items WHERE id = ${id!}`)[0]!;

describe('queue', () => {
  beforeEach(resetData);

  it('claims newest first, and only items in that state', async () => {
    const ids = await seedQueue(5);
    await seedQueue(2, 'pending_2');
    const got = await claim('pending_1', 'news_article', 3, 'w1');
    expect(got.map((c) => c.id).sort((a, b) => a - b)).toEqual([ids[2], ids[3], ids[4]]); // the three newest
    expect((await row(ids[4]!)).lease_owner).toBe('w1');
  });

  it('parallel workers never get the same item', async () => {
    await seedQueue(60);
    const batches = await Promise.all(
      Array.from({ length: 6 }, (_, i) => claim('pending_1', 'news_article', 10, `w${i}`)),
    );
    const all = batches.flat().map((c) => c.id);
    expect(all).toHaveLength(60);
    expect(new Set(all).size).toBe(60); // no duplicates
    expect(await claim('pending_1', 'news_article', 10, 'late')).toHaveLength(0); // all leased
  });

  it('an expired lease makes the item claimable again, and the slow worker can no longer write', async () => {
    const [id] = await seedQueue(1);
    await claim('pending_1', 'news_article', 1, 'slow');
    await sql`UPDATE analyzable_items SET lease_expires_at = now() - interval '1 second' WHERE id = ${id!}`; // the worker crashed or stalled
    const second = await claim('pending_1', 'news_article', 1, 'fast');
    expect(second.map((c) => c.id)).toEqual([id]);

    const result = { id: id!, relevant: true, score: 8, scopes: ['military'], reason: 'r' };
    expect(await finishStage1(result, 'slow', 'm', 'p', 5)).toBe(false); // fenced out
    expect((await row(id!)).state).toBe('pending_1');
    expect(await finishStage1(result, 'fast', 'm', 'p', 5)).toBe(true);
    expect((await row(id!)).state).toBe('pending_2');
  });

  it('stage 1 sends relevant items on and rejects the rest, keeping the label', async () => {
    const [a, b, c] = await seedQueue(3);
    await claim('pending_1', 'news_article', 3, 'w');
    await finishStage1(
      { id: a!, relevant: true, score: 8, scopes: ['ai', 'country:CHN'], reason: 'x' },
      'w',
      'm',
      'p',
      5,
    );
    await finishStage1({ id: b!, relevant: true, score: 3, scopes: ['ai'], reason: 'weak' }, 'w', 'm', 'p', 5);
    await finishStage1({ id: c!, relevant: false, score: 1, scopes: [], reason: 'joke' }, 'w', 'm', 'p', 5);
    expect((await row(a!)).state).toBe('pending_2');
    expect((await row(a!)).scopes).toEqual(['ai', 'country:CHN']);
    expect((await row(b!)).state).toBe('rejected_1'); // below the pass score
    expect((await row(c!)).state).toBe('rejected_1');
    expect((await row(c!)).reason_1).toBe('joke');
    expect((await row(a!)).lease_owner).toBeNull();
  });

  it('stage 2 makes important items ready and rejects the rest', async () => {
    const [a, b] = await seedQueue(2, 'pending_2');
    await claim('pending_2', 'news_article', 2, 'w');
    await finishStage2({ id: a!, summary: 'S', importance: 8, reason: 'r', textChars: 900 }, 'w', 'm', 'p', 6);
    await finishStage2({ id: b!, summary: 'S', importance: 4, reason: 'r', textChars: 900 }, 'w', 'm', 'p', 6);
    expect((await row(a!)).state).toBe('ready');
    expect((await row(b!)).state).toBe('rejected_2');
    expect((await row(a!)).text_chars).toBe(900);
  });

  it('stage 2 rejects an item the model calls old, whatever its importance, and keeps the flag', async () => {
    const [a, b, c] = await seedQueue(3, 'pending_2');
    await claim('pending_2', 'news_article', 3, 'w');
    await finishStage2(
      { id: a!, summary: 'S', importance: 9, reason: 'r', textChars: 900, oldNews: true },
      'w',
      'm',
      'p',
      6,
    );
    await finishStage2(
      { id: b!, summary: 'S', importance: 9, reason: 'r', textChars: 900, oldNews: false },
      'w',
      'm',
      'p',
      6,
    );
    await finishStage2({ id: c!, summary: 'S', importance: 9, reason: 'r', textChars: 900 }, 'w', 'm', 'p', 6);
    expect(await row(a!)).toMatchObject({ state: 'rejected_2', old_news: true, importance: 9, summary: 'S' });
    expect(await row(b!)).toMatchObject({ state: 'ready', old_news: false });
    expect(await row(c!)).toMatchObject({ state: 'ready', old_news: null }); // the prompt did not ask
  });

  it('a provider failure releases the items, counts nothing, and they wait before the next claim', async () => {
    const [id] = await seedQueue(1);
    await claim('pending_1', 'news_article', 1, 'w');
    expect(await release([id!], 'w', 30)).toBe(1);
    expect((await row(id!)).attempts).toBe(0);
    expect(await claim('pending_1', 'news_article', 1, 'w2')).toHaveLength(0); // still backing off
    await sql`UPDATE analyzable_items SET lease_expires_at = now() - interval '1 second' WHERE id = ${id!}`;
    expect(await claim('pending_1', 'news_article', 1, 'w2')).toHaveLength(1);
  });

  it('only the owner can release', async () => {
    const [id] = await seedQueue(1);
    await claim('pending_1', 'news_article', 1, 'w');
    expect(await release([id!], 'someone-else')).toBe(0);
    expect((await row(id!)).lease_owner).toBe('w');
  });

  it('bad answers count attempts; the last one marks the item failed with the error', async () => {
    const [id] = await seedQueue(1);
    for (let i = 1; i <= QUEUE.maxAttempts; i++) {
      await sql`UPDATE analyzable_items SET lease_expires_at = NULL, lease_owner = NULL WHERE id = ${id!}`;
      const got = await claim('pending_1', 'news_article', 1, 'w');
      expect(got).toHaveLength(1);
      await badAnswer([id!], 'w', 'Answer did not match triage_labels');
      expect((await row(id!)).attempts).toBe(i);
    }
    const final = await row(id!);
    expect(final.state).toBe('failed');
    expect(final.last_error).toContain('did not match');
    await sql`UPDATE analyzable_items SET lease_expires_at = NULL WHERE id = ${id!}`;
    expect(await claim('pending_1', 'news_article', 1, 'w')).toHaveLength(0); // failed items are not claimed
  });

  it('nextKind picks by value, not by size: news before tweets before comments, however big the backlog', async () => {
    const news = await seedQueue(1);
    const tweets = await seedQueue(3);
    const comments = await seedQueue(5);
    await sql`UPDATE analyzable_items SET kind = 'tweet' WHERE id = ANY(${tweets}::bigint[])`; // the queue only reads `kind`
    await sql`UPDATE analyzable_items SET kind = 'reddit_comment' WHERE id = ANY(${comments}::bigint[])`;
    expect(await nextKind('pending_1')).toBe('news_article'); // 1 item, but the most valuable
    await claim('pending_1', 'news_article', 10, 'w'); // the news is taken: not waiting any more
    expect(news).toHaveLength(1);
    expect(await nextKind('pending_1')).toBe('tweet');
    await claim('pending_1', 'tweet', 10, 'w');
    expect(await nextKind('pending_1')).toBe('reddit_comment');
    await claim('pending_1', 'reddit_comment', 10, 'w');
    expect(await nextKind('pending_1')).toBeNull();
    expect(await nextKind('ready')).toBeNull();
  });

  it('claim gives back the id of a 4chan post (the column of its arc), not 0', async () => {
    const t = await seedChanThread({
      queue: { op: 'pending_1', replies: 'pending_1' },
      replies: [{ text: 'A reply with enough words in it to be judged.' }],
    });
    const claimed = await claim('pending_1', 'chan_post', 10, 'w');
    expect(claimed.map((c) => c.itemId).sort()).toEqual([t.opId, ...t.replyIds].sort());
    expect(claimed.every((c) => c.kind === 'chan_post')).toBe(true);
  });

  it('nextKind puts a 4chan post after Reddit posts and before Reddit comments', async () => {
    const [post, chan, comment] = [
      await seedQueue(1),
      await seedChanThread({ queue: { op: 'pending_1', replies: 'skipped' } }),
      await seedQueue(1),
    ];
    await sql`UPDATE analyzable_items SET kind = 'reddit_post' WHERE id = ANY(${post}::bigint[])`;
    await sql`UPDATE analyzable_items SET kind = 'reddit_comment' WHERE id = ANY(${comment}::bigint[])`;
    expect(chan.opQueueId).toBeDefined();
    expect(await nextKind('pending_1')).toBe('reddit_post');
    await claim('pending_1', 'reddit_post', 10, 'w');
    expect(await nextKind('pending_1')).toBe('chan_post');
    await claim('pending_1', 'chan_post', 10, 'w');
    expect(await nextKind('pending_1')).toBe('reddit_comment');
  });

  it('a named lease has one holder at a time', async () => {
    expect(await takeLease('report', 'a', 60)).toBe(true);
    expect(await takeLease('report', 'b', 60)).toBe(false);
    expect(await takeLease('report', 'a', 60)).toBe(true); // the holder renews
    await sql`UPDATE analysis_leases SET expires_at = now() - interval '1 second'`;
    expect(await takeLease('report', 'b', 60)).toBe(true); // expired: b takes over
  });
});
