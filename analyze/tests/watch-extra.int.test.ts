// The queries of analyze/lib/watch-extra.ts against the test database: which source a news row belongs to, and the newest report.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedChanThread } from '../../test/analysis';
import { extraProblems, lastBySource, lastReports } from '../lib/watch-extra';

const news = (origin: string, externalId: string, collectedAgo: string, publishedAgo = '1 hour') =>
  sql`INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
      VALUES (${externalId}, ${origin}, 'A title', 'A body', now() - ${publishedAgo}::interval, now() - ${collectedAgo}::interval, 'kept')`;

const report = async (table: 'digests' | 'weekly_digests', ago: string, topic: string | null = null) => {
  const [run] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('report', now(), now(), 'done') RETURNING id::int`;
  if (table === 'digests')
    await sql`INSERT INTO digests (date, run_id, content, created_at) VALUES (current_date, ${run!.id}, '{}'::jsonb, now() - ${ago}::interval)`;
  else
    await sql`INSERT INTO weekly_digests (week_end, topic, run_id, content, created_at)
              VALUES (current_date, ${topic}, ${run!.id}, '{}'::jsonb, now() - ${ago}::interval)`;
};

describe('watch-extra queries', () => {
  beforeEach(resetData);

  it('puts each news row under its collector, and every other origin under rss, taking the newest of each', async () => {
    await news('gdelt', 'a', '10 minutes');
    await news('gdelt', 'b', '40 minutes');
    await news('rss:feed-one', 'c', '20 minutes');
    await news('galerts', 'd', '5 minutes');
    await news('hn', 'e', '2 hours');
    await news('anthropic', 'f', '1 minute'); // has no line of its own and is not rss either
    await news('arxiv', 'old', '5 days', '5 days'); // outside the window

    const last = await lastBySource();
    const minutes = (d: Date | null) => (d ? Math.round((Date.now() - d.getTime()) / 60_000) : null);
    expect(minutes(last.gdelt)).toBe(10);
    expect(minutes(last.rss)).toBe(5); // galerts is newer than rss:feed-one
    expect(minutes(last.hn)).toBe(120);
    expect(last.arxiv).toBeNull();
    expect(last.chan).toBeNull();
    expect(Object.keys(last).sort()).toEqual(['arxiv', 'chan', 'gdelt', 'gmw', 'hn', 'rss', 'wikinews']);
  });

  it('reads the newest 4chan post', async () => {
    await seedChanThread({ collectedAgo: '30 minutes' });
    await seedChanThread({ collectedAgo: '7 minutes' });
    const { chan } = await lastBySource();
    expect(Math.round((Date.now() - chan!.getTime()) / 60_000)).toBe(7);
  });

  it('reads the newest daily report, and the newest weekly of each topic apart', async () => {
    await report('digests', '30 hours');
    await report('digests', '2 hours');
    await report('weekly_digests', '3 days');
    await report('weekly_digests', '1 day', 'ai');
    const last = await lastReports(['ai', 'china']);
    const hours = (d: Date | null) => (d ? Math.round((Date.now() - d.getTime()) / 3_600_000) : null);
    expect(hours(last.daily)).toBe(2);
    expect(hours(last.weekly['']!)).toBe(72); // the general one is not the AI one
    expect(hours(last.weekly.ai!)).toBe(24);
    expect(last.weekly.china).toBeNull();
  });

  it('on an empty database every source and report is a problem, and a database error is not swallowed', async () => {
    const p = await extraProblems(new Date('2026-11-12T12:00:00Z'));
    const keys = p.map((x) => x.key);
    expect(keys).toContain('source:chan');
    expect(keys).toContain('source:gdelt');
    expect(keys).toContain('report:daily');
    expect(keys).toContain('report:weekly:general');
    await sql`ALTER TABLE chan_posts RENAME TO chan_posts_gone`;
    try {
      await expect(extraProblems()).rejects.toThrow();
    } finally {
      await sql`ALTER TABLE chan_posts_gone RENAME TO chan_posts`;
    }
  });
});
