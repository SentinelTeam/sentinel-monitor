import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { resetFake } from '../../test/fake-llm';
import { forgetWeeklyTopic } from '../../store/weekly-topic';
import { dbWeeklyDigests } from '../../api/weekly-digests/store';
import { weeklyDue, weeklyOnce } from '../steps/weekly';
import { WeeklyContent } from '../steps/weekly-schema';
import { PIPELINE } from '../config';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const NOW = new Date('2026-10-10T08:00:00Z');

// A daily digest with 6 points about AI (their item is tagged ai and country:USA, and sits in the military desk, as happens when a
// bigger tag wins) and one point about finance.
async function daily(date: string): Promise<number> {
  const [run] = await sql<
    { id: number }[]
  >`INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('report', now(), now(), 'done') RETURNING id::int`;
  const base = {
    kind: 'news_article',
    source: 'rss:x',
    title: 'T',
    url: null,
    publishedAt: `${date}T01:00:00.000Z`,
    summary: 's',
    importance: 8,
  };
  const content = {
    version: 1,
    date,
    window: { start: `${date}T00:00:00.000Z`, end: `${date}T06:00:00.000Z` },
    generatedAt: `${date}T07:00:00.000Z`,
    summary: 'd',
    top: [],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        points: Array.from({ length: 6 }, (_, i) => ({
          id: `military.${i + 1}`,
          headline: `AI point ${i + 1}`,
          text: 'What happened.',
          items: ['1'],
        })),
      },
      {
        desk: 'finance',
        label: 'Finance',
        points: [{ id: 'finance.1', headline: 'A finance point', text: 'Money.', items: ['2'] }],
      },
    ],
    items: { '1': { ...base, scopes: ['ai', 'country:USA'] }, '2': { ...base, scopes: ['finance'] } },
    counts: { items: 2, points: 7, sections: 2 },
  };
  const [d] = await sql<
    { id: number }[]
  >`INSERT INTO digests (date, run_id, content) VALUES (${date}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb) RETURNING id::int`;
  return d!.id;
}
const rows = async () => sql`SELECT id::int, topic, content FROM weekly_digests ORDER BY id`;

describe('a topic weekly (ai)', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('keeps the points about the topic whatever desk they are in, files them under subcategories, and writes themes and a bottom line', async () => {
    const digestId = await daily('2026-10-09');
    const out = await weeklyOnce('w1', { now: NOW, topic: 'ai' });
    expect(out).toMatchObject({ status: 'done', points: 6, storylines: 3 }); // the finance point is not about AI
    const [row] = await rows();
    expect(row!.topic).toBe('ai');
    const content = WeeklyContent.parse(row!.content);
    expect(content.topic).toBe('ai');
    expect(content.sections.map((s) => s.desk).sort()).toEqual(['capability', 'other', 'safety']); // "nonsense" became "other"
    expect(content.sections.find((s) => s.desk === 'safety')!.label).toBe('Safety');
    expect(content.themes).toEqual([{ text: 'A theme.', sources: [`${digestId}/1`] }]); // the id it was not offered is gone
    expect(content.bottomLine).toEqual([{ text: 'Where it stands.', sources: [] }]);
    expect(content.summaryClaims?.[0]?.text).toBe('Summary sentence.');
    const top = content.sections.flatMap((s) => s.storylines).find((l) => content.top.includes(l.id))!;
    expect(top.regions).toEqual(['United States']);
  });

  it('never touches the general weekly: it is a separate row, the general queries ignore it, and the general one is unchanged', async () => {
    await daily('2026-10-09');
    // the topic weekly alone does not make the general one due or done
    expect(await weeklyDue(NOW)).toBe(true);
    expect(await weeklyDue(NOW, 'ai')).toBe(true);
    await weeklyOnce('w1', { now: NOW, topic: 'ai' });
    expect(await weeklyDue(NOW)).toBe(true); // the general weekly is still due
    expect(await weeklyDue(NOW, 'ai')).toBe(false);

    expect((await weeklyOnce('w1', { now: NOW })).status).toBe('done');
    const [aiRow, general] = await rows();
    expect(aiRow!.topic).toBe('ai');
    expect(general!.topic).toBeNull();
    const before = JSON.stringify(general!.content);

    // making the topic weekly again adds a row and leaves the general one byte for byte as it was
    await weeklyOnce('w1', { now: NOW, topic: 'ai' });
    const after = await rows();
    expect(after).toHaveLength(3);
    expect(JSON.stringify(after.find((r) => r.id === general!.id)!.content)).toBe(before);
    expect(await weeklyDue(NOW)).toBe(false);
  });

  it('an unknown topic fails without writing anything', async () => {
    await daily('2026-10-09');
    expect(await weeklyOnce('w1', { now: NOW, topic: 'cats' })).toMatchObject({ status: 'failed' });
    expect(await rows()).toHaveLength(0);
  });

  // A weekly of an earlier week, about the topic or the general one, that had `n` storylines at severity 8.
  async function earlier(weekEnd: string, n: number, topic: string | null): Promise<void> {
    const [run] = await sql<{ id: number }[]>`
      INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('weekly', now(), now(), 'done') RETURNING id::int`;
    const content = {
      sections: [
        { desk: 'safety', storylines: Array.from({ length: n }, (_, i) => ({ id: `safety.${i + 1}`, severity: 8 })) },
      ],
    };
    await sql`INSERT INTO weekly_digests (week_end, topic, run_id, content)
              VALUES (${weekEnd}::date, ${topic}, ${run!.id}, ${JSON.stringify(content)}::jsonb)`;
  }

  it('scales its top against the earlier weeklies of the same topic, not the general ones', async () => {
    const saved = PIPELINE.weeklyTopicTop;
    PIPELINE.weeklyTopicTop = { ...saved, base: 1, min: 1 }; // the real rule (base 6) on a scale three storylines can show
    try {
      await daily('2026-10-09'); // 3 storylines at 8 this week
      for (const weekEnd of ['2026-09-25', '2026-10-02']) {
        await earlier(weekEnd, 1, 'ai'); // the AI weeklies before: usually 1 at 8, so this week is three times as heavy
        await earlier(weekEnd, 12, null); // the general ones, newer rows of the same weeks: they must not count
      }
      await weeklyOnce('w1', { now: NOW, topic: 'ai' });
      const [row] = await sql`SELECT content FROM weekly_digests WHERE topic = 'ai' AND week_end = '2026-10-09'`;
      expect(WeeklyContent.parse(row!.content).top).toHaveLength(3); // against the general ones it would have been 1
    } finally {
      PIPELINE.weeklyTopicTop = saved;
    }
  });

  // Deploying before `pnpm db:migrate` must not take the general weekly down.
  describe('on a database that does not have the topic column yet', () => {
    beforeEach(async () => {
      await sql`DROP INDEX IF EXISTS weekly_digests_week_end_idx`;
      await sql`ALTER TABLE weekly_digests DROP COLUMN topic`;
      forgetWeeklyTopic();
    });
    afterEach(async () => {
      await sql`ALTER TABLE weekly_digests ADD COLUMN topic text`;
      await sql`CREATE INDEX weekly_digests_week_end_idx ON weekly_digests (topic, week_end)`;
      forgetWeeklyTopic();
    });

    it('still makes, finds and reads the general weekly, and the topic weeklies simply are not there', async () => {
      await daily('2026-10-09');
      expect(await weeklyDue(NOW)).toBe(true);
      expect(await weeklyDue(NOW, 'ai')).toBe(true); // due, but see below: making it fails cleanly
      expect((await weeklyOnce('w1', { now: NOW })).status).toBe('done');
      expect(await weeklyDue(NOW)).toBe(false);
      expect((await sql`SELECT count(*)::int AS n FROM weekly_digests`)[0]!.n).toBe(1);
      expect(await dbWeeklyDigests.list()).toHaveLength(1);
      expect((await dbWeeklyDigests.get('latest'))?.weekEnd).toBe('2026-10-09');
      expect(await dbWeeklyDigests.list('ai')).toEqual([]); // never a general weekly passed off as the AI one
      expect(await dbWeeklyDigests.get('latest', 'ai')).toBeNull();
    });

    it('a weekly about a topic fails with a clear message and writes nothing', async () => {
      await daily('2026-10-09');
      const out = await weeklyOnce('w1', { now: NOW, topic: 'ai' });
      expect(out).toMatchObject({ status: 'failed' });
      expect((out as { error: string }).error).toContain('pnpm db:migrate');
      expect((await sql`SELECT count(*)::int AS n FROM weekly_digests`)[0]!.n).toBe(0);
    });
  });
});
