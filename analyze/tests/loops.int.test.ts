import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { calls, fake, resetFake } from '../../test/fake-llm';
import { startPipeline } from '../steps/loops';
import { ReportContent } from '../steps/report-schema';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const wait = async (what: () => Promise<boolean>, ms = 15_000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await what()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out waiting');
};

describe('the pipeline, all loops together', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('takes collected items to a stored report, with several workers at once', async () => {
    // The report below is for the day ending 2035-10-08 06:00 UTC: 70 items published in it, and 5 published a week earlier.
    for (let i = 0; i < 70; i++) {
      await sql`INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
                VALUES (${'e' + i}, 'rss:test', ${'Troop movements reported near the border, report ' + i}, 'Details of the movement.', '2035-10-07T12:00:00Z', now(), 'kept')`;
    }
    for (let i = 0; i < 5; i++) {
      await sql`INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
                VALUES (${'old' + i}, 'rss:test', ${'Earlier troop movements near the border, report ' + i}, 'Details of the movement.', '2035-09-30T12:00:00Z', now(), 'kept')`;
    }
    // one article the text service has not finished with: analysis must leave it alone
    await sql`INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
              VALUES ('late', 'rss:test', 'An article still waiting for its text', 'x', now(), now(), 'pending')`;
    fake.scopes = ['military', 'country:UKR'];

    const pipeline = startPipeline({
      idleMs: 30,
      errorMs: 30,
      reportCheckMs: 30,
      statusEveryMs: 3_600_000,
      stage1Workers: 3,
      stage2Workers: 3,
      // A date after the items' real enqueue time, so they all count as enqueued before the day's end.
      now: () => new Date('2035-10-08T07:00:00Z'),
      log: () => {},
    });
    await wait(async () => Number((await sql`SELECT count(*) AS n FROM digests`)[0]!.n) === 1);
    await pipeline.stop();

    const states = (await sql`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY state`).reduce<
      Record<string, number>
    >((m, r) => ((m[r.state as string] = r.n as number), m), {});
    // the 70 published in the day are reported; the 5 from a week earlier went through both stages but wait for their own day's
    // report; the article still waiting for its text was never enqueued
    expect(states).toEqual({ reported: 70, ready: 5 });
    expect(calls.triage_labels).toBe(3); // 75 items in batches of 25
    expect(calls.item_review).toBe(75);
    const content = ReportContent.parse((await sql`SELECT content FROM digests`)[0]!.content);
    expect(content.counts.items).toBe(70);
    expect(content.sections[0]!.desk).toBe('country:UKR'); // both desks tie at 70 items: the alphabetical one
    // no item was handled twice
    expect((await sql`SELECT count(*)::int AS n FROM analyzable_items WHERE lease_owner IS NOT NULL`)[0]!.n).toBe(0);
  });

  it('stops promptly, even while idle', async () => {
    const pipeline = startPipeline({
      idleMs: 60_000,
      errorMs: 60_000,
      reportCheckMs: 60_000,
      statusEveryMs: 3_600_000,
      log: () => {},
    });
    const started = Date.now();
    await pipeline.stop();
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
