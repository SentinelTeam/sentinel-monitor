// The queries of analyze/lib/watch-extra.ts against the test database: which source a news row belongs to, and the newest report.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedChanThread, seedQueue, seedRedditThread } from '../../test/analysis';
import { FILTER_SHADOW, NOVELTY } from '../config';
import { extraProblems, lastBySource, lastReports, workerFacts } from '../lib/watch-extra';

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
  describe('workerFacts', () => {
    const off = { shadow: false, novelty: false, signals: false };

    it('reads nothing for a worker that is off', async () => {
      expect(await workerFacts(off)).toEqual({ shadow: null, novelty: null, signals: null });
    });

    it('shadow: counts the judged comments of the last day that waited over an hour without a score, and the newest score', async () => {
      const t = await seedRedditThread({
        postState: 'rejected_1',
        comments: [
          { text: 'old unscored', state: 'rejected_1' },
          { text: 'old scored', state: 'ready' },
          { text: 'just judged', state: 'rejected_1' }, // waited under an hour: not waiting yet
          { text: 'not judged', state: 'pending_1' },
          { text: 'too old for the worker', state: 'rejected_1' },
        ],
      });
      const [a, b, c, d, e] = t.commentQueueIds as [number, number, number, number, number];
      await sql`UPDATE analyzable_items SET updated_at = now() - interval '3 hours' WHERE id IN (${a}, ${b}, ${d}, ${e})`;
      await sql`UPDATE analyzable_items SET enqueued_at = now() - interval '30 hours' WHERE id = ${e}`;
      await sql`INSERT INTO filter_scores (item_id, model, score, scored_at) VALUES (${b}, ${FILTER_SHADOW.model}, 0.1, now() - interval '20 minutes')`;
      await sql`INSERT INTO filter_scores (item_id, model, score, scored_at) VALUES (${c}, 'another_model', 0.1, now())`;

      const f = (await workerFacts({ ...off, shadow: true })).shadow!;
      expect(f.waiting).toBe(1); // only "old unscored"
      expect(f.scoredLastDay).toBe(1); // the other model's score is not this worker's
      expect(Math.round((Date.now() - f.newestScore!.getTime()) / 60_000)).toBe(20);
    });

    it('novelty: counts kept items that waited over 6 h for a vector, and the newest vector', async () => {
      const ids = await seedQueue(3, 'ready');
      await sql`UPDATE analyzable_items SET summary = 'A summary.', updated_at = now() - interval '7 hours' WHERE id IN (${ids[0]!}, ${ids[1]!})`;
      await sql`UPDATE analyzable_items SET summary = 'A summary.' WHERE id = ${ids[2]!}`; // kept a moment ago
      await sql`INSERT INTO item_embeddings (item_id, model, embedding, english, published_at, created_at)
                VALUES (${ids[1]!}, ${NOVELTY.model}, ${`[${new Array(512).fill(0.1).join(',')}]`}::vector, true, now(), now() - interval '45 minutes')`;
      const f = (await workerFacts({ ...off, novelty: true })).novelty!;
      expect(f.waiting).toBe(1); // ids[0]: old and without a vector
      expect(Math.round((Date.now() - f.newestVector!.getTime()) / 60_000)).toBe(45);
    });

    it('signals: the newest run, or none', async () => {
      expect((await workerFacts({ ...off, signals: true })).signals).toEqual({ lastRun: null });
      await sql`INSERT INTO country_lead_runs (country, day, prompt, model, comments, shown, leads, created_at)
                VALUES ('SRB', current_date, 'early-signals.v1', 'm', 900, 300, 2, now() - interval '2 hours')`;
      const last = (await workerFacts({ ...off, signals: true })).signals!.lastRun!;
      expect(Math.round((Date.now() - last.getTime()) / 3_600_000)).toBe(2);
    });

    it('a query that runs too long is an error, not a hang', async () => {
      // the same statement_timeout the facts run under, here on a statement that cannot finish
      await expect(
        sql.begin(async (tx) => {
          await tx.unsafe('SET LOCAL statement_timeout = 50');
          await tx`SELECT pg_sleep(2)`;
        }),
      ).rejects.toThrow(/statement timeout/);
    });
  });
});
