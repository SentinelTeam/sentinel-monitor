import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedChanThread } from '../../test/analysis';
import { PIPELINE } from '../config';
import { enqueue } from '../steps/enqueue';

const news = async (title: string, over: { body?: string; status?: string; collectedAgo?: string } = {}) => {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
    VALUES (${`e${Math.random()}`}, 'rss:test', ${title}, ${over.body ?? 'Some details.'}, now(), now() - ${over.collectedAgo ?? '1 minute'}::interval, ${over.status ?? 'kept'})
    RETURNING id::int`;
  return r!.id;
};
const queued = async () =>
  sql`SELECT n.title, q.state, q.skip_reason FROM analyzable_items q JOIN news_articles n ON n.id = q.news_article_id ORDER BY n.title`;

describe('enqueue', () => {
  beforeEach(resetData);

  it('queues normal items and records the ones the rules rule out, with the reason', async () => {
    await news('PLA vessels reported near Kinmen');
    await news('hi', { body: '' }); // under 25 characters
    const out = await enqueue();
    expect(out).toMatchObject({ queued: 1, skipped: 1, more: false });
    const rows = await queued();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { title: 'PLA vessels reported near Kinmen', state: 'pending_1', skip_reason: null },
        { title: 'hi', state: 'skipped', skip_reason: 'too short' },
      ]),
    );
  });

  it('holds news back until the text service is done with it, then queues it', async () => {
    const id = await news('Convoy crosses the northern border', { status: 'pending' });
    expect((await enqueue()).queued).toBe(0);
    await sql`UPDATE news_articles SET text_status = 'fetched', text_ready_at = now() WHERE id = ${id}`;
    expect((await enqueue()).queued).toBe(1);
  });

  it('is idempotent: a second pass queues nothing new and does not touch items that moved on', async () => {
    await news('Explosions reported near the airbase');
    await enqueue();
    await sql`UPDATE analyzable_items SET state = 'ready'`;
    expect(await enqueue()).toMatchObject({ queued: 0, skipped: 0 });
    expect((await queued())[0]!.state).toBe('ready');
  });

  it('finds a news article that was waiting for its text even after a newer one was queued', async () => {
    const early = await news('Early article still waiting for its text', { status: 'pending' }); // lower id
    await news('Later article, text already there'); // higher id: queued first, so the watermark moves above `early`
    expect((await enqueue()).queued).toBe(1);
    await sql`UPDATE news_articles SET text_status = 'fetched', text_ready_at = now() WHERE id = ${early}`;
    expect((await enqueue()).queued).toBe(1); // found below the watermark, by the straggler scan
    expect(await queued()).toHaveLength(2);
  });

  it('after the first pass only looks above what is already queued', async () => {
    await news('First article about a convoy');
    await enqueue();
    await news('Second article about a convoy');
    expect(await enqueue()).toMatchObject({ queued: 1, skipped: 0 });
    expect(await enqueue()).toMatchObject({ queued: 0, skipped: 0 });
  });

  it('works through a backlog in batches, oldest first, without missing or repeating', async () => {
    for (let i = 0; i < 5; i++) await news(`Article number ${i} about a convoy`);
    const { PIPELINE } = await import('../config');
    const was = PIPELINE.enqueueBatch;
    PIPELINE.enqueueBatch = 2;
    try {
      expect(await enqueue()).toMatchObject({ queued: 2, more: true });
      expect(await enqueue()).toMatchObject({ queued: 2, more: true });
      expect(await enqueue()).toMatchObject({ queued: 1, more: false });
      expect(await enqueue()).toMatchObject({ queued: 0 });
    } finally {
      PIPELINE.enqueueBatch = was;
    }
    expect(await queued()).toHaveLength(5);
  });

  it('skips an item published long ago even though it was collected just now', async () => {
    const [r] = await sql<{ id: number }[]>`
      INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
      VALUES ('old', 'rss:test', 'A convoy crossed the border, an old report', 'Details of the report.', now() - interval '90 days', now(), 'kept') RETURNING id::int`;
    expect(r!.id).toBeGreaterThan(0);
    await news('A fresh report about the convoy');
    expect(await enqueue()).toMatchObject({ queued: 1, skipped: 1 });
    const rows =
      await sql`SELECT n.title, q.state, q.skip_reason FROM analyzable_items q JOIN news_articles n ON n.id = q.news_article_id WHERE q.state = 'skipped'`;
    expect(rows).toEqual([
      { title: 'A convoy crossed the border, an old report', state: 'skipped', skip_reason: 'stale' },
    ]);
  });

  it('ignores items collected before the lookback', async () => {
    await news('Old report about a convoy', { collectedAgo: '10 days' });
    expect((await enqueue()).queued).toBe(0);
  });
});

describe('enqueue, 4chan posts', () => {
  const chanQueued = async () =>
    sql`SELECT c.is_op, q.state, q.skip_reason, c.body FROM analyzable_items q JOIN chan_posts c ON c.id = q.chan_post_id ORDER BY c.post_no`;
  beforeEach(async () => {
    await resetData();
    PIPELINE.chan.enabled = true;
  });
  afterEach(() => {
    PIPELINE.chan.enabled = false;
  });

  it('queues nothing of 4chan while the switch is off', async () => {
    PIPELINE.chan.enabled = false;
    await seedChanThread({ replies: [{ text: 'A reply with enough words in it to be judged.' }] });
    expect(await enqueue()).toMatchObject({ queued: 0, skipped: 0 });
    expect(await chanQueued()).toHaveLength(0);
  });

  it('queues the first post and every reply of a thread, each as an item of its own', async () => {
    await seedChanThread({
      replies: [
        { text: 'The leaked build is on the usual mirror, hash below.' },
        { text: 'Confirmed, I downloaded it an hour ago.' },
      ],
    });
    expect(await enqueue()).toMatchObject({ queued: 3, skipped: 0 });
    const rows = await chanQueued();
    expect(rows.map((r) => [r.is_op, r.state])).toEqual([
      [true, 'pending_1'],
      [false, 'pending_1'],
      [false, 'pending_1'],
    ]);
    expect((await sql`SELECT kind FROM analyzable_items`).every((r) => r.kind === 'chan_post')).toBe(true);
  });

  it('records the posts the rules rule out: a reply that only quotes, a picture with no text', async () => {
    await seedChanThread({
      op: null,
      subject: null,
      replies: [{ text: 'lol', quotes: 1000000 }, { text: 'A reply that says something worth reading, at length.' }],
    });
    expect(await enqueue()).toMatchObject({ queued: 1, skipped: 2 });
    expect((await chanQueued()).map((r) => [r.state, r.skip_reason])).toEqual([
      ['skipped', 'too short'],
      ['skipped', 'too short'],
      ['pending_1', null],
    ]);
  });

  it('skips a post more than a week old', async () => {
    await seedChanThread({
      publishedAgo: '9 days',
      collectedAgo: '1 minute',
      replies: [{ text: 'A reply with enough words in it to be judged.' }],
    });
    expect(await enqueue()).toMatchObject({ queued: 0, skipped: 2 });
    expect((await chanQueued()).map((r) => r.skip_reason)).toEqual(['stale', 'stale']);
  });

  it('on the first pass only takes what was collected in the last hours: what was stored before the switch is history', async () => {
    await seedChanThread({
      collectedAgo: '2 days',
      replies: [{ text: 'An old reply with enough words in it to be judged.' }],
    });
    await seedChanThread({
      collectedAgo: '1 minute',
      subject: 'Recent thread',
      replies: [{ text: 'A recent reply with enough words in it to be judged.' }],
    });
    expect(await enqueue()).toMatchObject({ queued: 2, skipped: 0 });
    expect((await chanQueued()).map((r) => r.body).join(' ')).not.toMatch(/old reply/);
  });

  it('after the first pass only looks above what is queued, and finds the posts that came in since', async () => {
    await seedChanThread({ replies: [{ text: 'A first reply with enough words in it to be judged.' }] });
    await enqueue();
    await seedChanThread({ replies: [{ text: 'A later reply with enough words in it to be judged.' }] });
    expect(await enqueue()).toMatchObject({ queued: 2 });
    expect(await enqueue()).toMatchObject({ queued: 0, skipped: 0 });
    expect(await chanQueued()).toHaveLength(4);
  });
});
