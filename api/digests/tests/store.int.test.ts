// The kept items a report left out (api/digests/store.ts, kept) on a real database: which items count, their order and their names.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { Digest } from '../schemas';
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

  it('links a kept Hacker News item to its article, with the story’s page as the discussion', async () => {
    await digest('2026-11-26');
    const id = await news({ origin: 'hn' });
    const [a] = await sql<{ external_id: string }[]>`
      SELECT n.external_id FROM analyzable_items q JOIN news_articles n ON n.id = q.news_article_id WHERE q.id = ${id}`;
    expect((await dbDigests.kept('2026-11-26'))?.items[0]).toMatchObject({
      source: 'hn',
      url: expect.stringContaining('https://site.example/'),
      discussionUrl: `https://news.ycombinator.com/item?id=${a!.external_id}`,
    });
  });
});

describe('digests: a stored report read again', () => {
  beforeEach(resetData);

  it('gets the discussion link of its Hacker News items, which a report stored earlier does not have', async () => {
    const hn = await news({ origin: 'hn', state: 'reported' });
    const bbc = await news({ origin: 'rss:bbc', state: 'reported' });
    const item = (source: string) => ({
      kind: 'news_article',
      source,
      title: 'T',
      url: 'https://blog.example/post',
      publishedAt: '2026-11-25T12:00:00.000Z',
      summary: 's',
      importance: 7,
      scopes: ['ai'],
    });
    const content = {
      version: 1,
      date: '2026-11-26',
      window: WINDOW,
      generatedAt: '2026-11-26T08:00:00.000Z',
      summary: 'd',
      top: [],
      sections: [{ desk: 'ai', label: 'AI', points: [{ id: 'ai.1', headline: 'H', text: 'T', items: [hn, bbc] }] }],
      items: { [hn]: item('hn'), [bbc]: item('rss:bbc') },
      counts: { items: 2, points: 1, sections: 1 },
    };
    const [run] = await sql<{ id: number }[]>`
      INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('report', now(), now(), 'done') RETURNING id::int`;
    await sql`INSERT INTO digests (date, run_id, content) VALUES ('2026-11-26', ${run!.id}, ${JSON.stringify(content)}::jsonb)`;
    const [a] = await sql<{ external_id: string }[]>`
      SELECT n.external_id FROM analyzable_items q JOIN news_articles n ON n.id = q.news_article_id WHERE q.id = ${hn}`;

    const got = Digest.parse(await dbDigests.get('2026-11-26'));
    expect(got.report.items[hn]!.discussionUrl).toBe(`https://news.ycombinator.com/item?id=${a!.external_id}`);
    expect(got.report.items[bbc]!.discussionUrl).toBeUndefined();
  });
});
