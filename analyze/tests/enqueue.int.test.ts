import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { enqueue } from '../steps/enqueue';

const news = async (title: string, over: { body?: string; status?: string; collectedAgo?: string } = {}) => {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
    VALUES (${`e${Math.random()}`}, 'rss:test', ${title}, ${over.body ?? 'Some details.'}, now(), now() - ${over.collectedAgo ?? '1 minute'}::interval, ${over.status ?? 'kept'})
    RETURNING id::int`;
  return r!.id;
};
const queued = async () => sql`SELECT n.title, q.state, q.skip_reason FROM analyzable_items q JOIN news_articles n ON n.id = q.news_article_id ORDER BY n.title`;

describe('enqueue', () => {
  beforeEach(resetData);

  it('queues normal items and records the ones the rules rule out, with the reason', async () => {
    await news('PLA vessels reported near Kinmen');
    await news('hi', { body: '' }); // under 25 characters
    const out = await enqueue();
    expect(out).toMatchObject({ queued: 1, skipped: 1, more: false });
    const rows = await queued();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      { title: 'PLA vessels reported near Kinmen', state: 'pending_1', skip_reason: null },
      { title: 'hi', state: 'skipped', skip_reason: 'too short' },
    ]));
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

  it('ignores items collected before the lookback', async () => {
    await news('Old report about a convoy', { collectedAgo: '10 days' });
    expect((await enqueue()).queued).toBe(0);
  });
});
