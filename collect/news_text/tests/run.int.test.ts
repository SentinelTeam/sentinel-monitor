// One pass of the text service on a real database, with rows that need no page (so no network): what it marks and what it stores.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { runOnce } from '../run';

let n = 0;
async function article(o: { url?: string | null; body?: string | null }): Promise<number> {
  const i = n++;
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, url, body, published_at, collected_at)
    VALUES (${`t${i}`}, 'rss:test', ${`Title ${i}`}, ${o.url ?? null}, ${o.body ?? null}, now(), now())
    RETURNING id::int`;
  return a!.id;
}
const row = async (id: number) =>
  (
    await sql<{ text_status: string; text_error: string | null; ready: boolean }[]>`
    SELECT text_status, text_error, text_ready_at IS NOT NULL AS ready FROM news_articles WHERE id = ${id}`
  )[0]!;

describe('text service: one pass', () => {
  beforeEach(resetData);

  it('stores why a row failed, and no reason on a row that did not', async () => {
    const noUrl = await article({ body: 'A short snippet.' }); // too short to keep, and no page to fetch
    const video = await article({ url: 'https://www.youtube.com/watch?v=abc', body: null }); // never an article: not requested
    const long = await article({ body: 'A sentence of an article. '.repeat(100) }); // already an article
    expect(await runOnce()).toBe(3);
    expect(await row(noUrl)).toEqual({ text_status: 'failed', text_error: 'no url', ready: true });
    expect(await row(video)).toEqual({ text_status: 'failed', text_error: 'video or social page', ready: true });
    expect(await row(long)).toEqual({ text_status: 'kept', text_error: null, ready: true });
  });

  it('has nothing to do when no row is pending', async () => {
    await article({ body: 'A short snippet.' });
    await runOnce();
    expect(await runOnce()).toBe(0);
  });
});
