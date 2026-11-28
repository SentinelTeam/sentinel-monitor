// The kept items a report left out (api/digests/store.ts, kept) on a real database: which items count, their order and their names.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { dbDigests } from '../store';

const WINDOW = { start: '2026-11-25T06:00:00.000Z', end: '2026-11-26T06:00:00.000Z' };
const IN_WINDOW = '2026-11-25T12:00:00Z';

async function digest(date: string, window = WINDOW): Promise<number> {
  const [run] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('report', now(), now(), 'done') RETURNING id::int`;
  const [d] = await sql<{ id: number }[]>`
    INSERT INTO digests (date, run_id, content) VALUES (${date}::date, ${run!.id}, ${JSON.stringify({ window })}::jsonb) RETURNING id::int`;
  return d!.id;
}

let n = 0;
interface Seed {
  origin?: string;
  state?: string;
  importance?: number | null;
  enqueuedAt?: string;
  reportId?: number | null;
}
async function news(o: Seed = {}): Promise<string> {
  const i = n++;
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, url, body, published_at, collected_at, text_status)
    VALUES (${`k${i}`}, ${o.origin ?? 'rss:test'}, ${`Title ${i}`}, ${`https://site.example/a${i}`}, 'Body', ${IN_WINDOW}::timestamptz, now(), 'kept')
    RETURNING id::int`;
  const [q] = await sql<{ id: number }[]>`
    INSERT INTO analyzable_items (kind, news_article_id, state, importance, summary, reason_2, scopes, enqueued_at, report_id)
    VALUES ('news_article', ${a!.id}, ${o.state ?? 'ready'}, ${o.importance === undefined ? 7 : o.importance}, ${`Summary ${i}`}, 'Why', ${['ai']},
            ${o.enqueuedAt ?? IN_WINDOW}::timestamptz, ${o.reportId ?? null})
    RETURNING id::int`;
  return String(q!.id);
}

describe('digests: the kept items a report left out', () => {
  beforeEach(resetData);

  it('is null when there is no report for the date', async () => {
    expect(await dbDigests.kept('2026-11-26')).toBeNull();
    expect(await dbDigests.kept('latest')).toBeNull();
  });

  it('gives the items kept in the report’s window that are not in it, and none of the others', async () => {
    const earlier = await digest('2026-11-25', { start: '2026-11-24T06:00:00.000Z', end: '2026-11-25T06:00:00.000Z' });
    const report = await digest('2026-11-26');
    const waiting = await news({ origin: 'rss:bbc-chinese' }); // kept, in no report
    const elsewhere = await news({ state: 'reported', reportId: earlier }); // kept, in another report
    await news({ state: 'reported', reportId: report }); // in this report
    await news({ state: 'rejected_2' }); // not kept
    await news({ state: 'pending_2', importance: null }); // not judged yet
    await news({ enqueuedAt: '2026-11-24T12:00:00Z' }); // kept, but another day
    await news({ enqueuedAt: WINDOW.end }); // the window's end is the next day's start

    const kept = await dbDigests.kept('2026-11-26');
    expect(kept?.date).toBe('2026-11-26');
    expect(kept?.items.map((i) => [i.id, i.reportDate]).sort()).toEqual(
      [
        [waiting, null],
        [elsewhere, '2026-11-25'],
      ].sort(),
    );
    expect(kept?.items.find((i) => i.id === waiting)).toMatchObject({
      kind: 'news_article',
      source: 'rss:bbc-chinese',
      url: expect.stringContaining('https://site.example/'),
      discussionUrl: null,
      publishedAt: '2026-11-25T12:00:00.000Z',
      importance: 7,
      reason: 'Why',
      scopes: ['ai'],
    });
  });

  it('lists them most important first, and "latest" is the newest report', async () => {
    await digest('2026-11-25', { start: '2026-11-24T06:00:00.000Z', end: '2026-11-25T06:00:00.000Z' });
    await digest('2026-11-26');
    const low = await news({ importance: 5 });
    const high = await news({ importance: 9 });
    const mid = await news({ importance: 7 });
    const kept = await dbDigests.kept('latest');
    expect(kept?.date).toBe('2026-11-26');
    expect(kept?.items.map((i) => i.id)).toEqual([high, mid, low]);
    expect(kept?.scopeLabels).toEqual({ ai: 'AI' }); // the names of the scopes its items carry
  });

  it('uses the newest report of a date that has two', async () => {
    const first = await digest('2026-11-26');
    await digest('2026-11-26'); // made again: the one shown
    const inFirst = await news({ state: 'reported', reportId: first });
    expect((await dbDigests.kept('2026-11-26'))?.items.map((i) => i.id)).toEqual([inFirst]);
  });
});
