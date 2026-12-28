// The trends' query (api/trends/store.ts) on a real database: the week by publication date, the topics, what counts.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { dbTrends } from '../store';

let n = 0;
interface Seed {
  scopes?: string[];
  importance?: number;
  published?: string;
  enqueued?: string; // when the analysis took it in (default: the publication)
  state?: string;
}
async function item(o: Seed = {}): Promise<void> {
  const i = n++;
  const published = o.published ?? '2031-03-12T12:00:00Z'; // a Wednesday; its week starts on Monday 2031-03-10
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, url, body, published_at, collected_at, text_status)
    VALUES (${`tr${i}`}, 'rss:test', ${`Title ${i}`}, ${`https://site${i}.example/a`}, 'Body', ${published}, now(), 'kept')
    RETURNING id::int`;
  await sql`
    INSERT INTO analyzable_items (kind, news_article_id, state, importance, summary, scopes, enqueued_at)
    VALUES ('news_article', ${a!.id}, ${o.state ?? 'ready'}, ${o.importance ?? 8}, 'Summary', ${o.scopes ?? ['ai']}, ${o.enqueued ?? published})`;
}
// The dates differ in every test, so the hour-long memory of the store never answers for another test.
const count = async (from: string, to: string) =>
  (await dbTrends.counts(from, to)).sort((a, b) =>
    `${a.week}${a.topic}${a.importance}`.localeCompare(`${b.week}${b.topic}${b.importance}`),
  );

describe('trends: counts', () => {
  beforeEach(resetData);

  it('counts kept items by topic, week and importance', async () => {
    await item();
    await item();
    await item({ importance: 9 });
    await item({ scopes: ['military'], published: '2031-03-19T08:00:00Z' });
    expect(await count('2031-03-10', '2031-03-24')).toEqual([
      { week: '2031-03-10', topic: 'ai', importance: 8, items: 2 },
      { week: '2031-03-10', topic: 'ai', importance: 9, items: 1 },
      { week: '2031-03-17', topic: 'military', importance: 8, items: 1 },
    ]);
  });

  it('gives an item of two topics to both, and leaves its countries out', async () => {
    await item({ scopes: ['cyber', 'finance', 'country:IRN'], published: '2031-04-02T12:00:00Z' });
    expect((await count('2031-03-31', '2031-04-07')).map((r) => r.topic)).toEqual(['cyber', 'finance']);
  });

  it('counts only what stage 2 kept', async () => {
    await item({ published: '2031-05-07T12:00:00Z' });
    await item({ published: '2031-05-07T12:00:00Z', state: 'reported' });
    await item({ published: '2031-05-07T12:00:00Z', state: 'rejected_2', importance: 3 });
    await item({ published: '2031-05-07T12:00:00Z', state: 'pending_2' });
    expect((await count('2031-05-05', '2031-05-12')).reduce((a, r) => a + r.items, 0)).toBe(2);
  });

  it('a week is Monday to Sunday in UTC, by publication and not by when the analysis took the item in', async () => {
    await item({ published: '2031-06-08T23:59:00Z' }); // Sunday night: the week of 2 June
    await item({ published: '2031-06-09T00:00:00Z' }); // Monday: the week of 9 June
    await item({ published: '2031-06-04T12:00:00Z', enqueued: '2031-06-11T12:00:00Z' }); // taken in a week late: still the week of 2 June
    await item({ published: '2031-06-16T00:00:00Z' }); // after the period
    expect(await count('2031-06-02', '2031-06-16')).toEqual([
      { week: '2031-06-02', topic: 'ai', importance: 8, items: 2 },
      { week: '2031-06-09', topic: 'ai', importance: 8, items: 1 },
    ]);
  });
});
