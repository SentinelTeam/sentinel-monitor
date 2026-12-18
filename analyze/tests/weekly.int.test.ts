import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { fake, resetFake } from '../../test/fake-llm';
import { LlmError } from '../lib/llm-error';
import { takeLease } from '../lib/queue';
import { PIPELINE } from '../config';
import { weeklyDue, weeklyOnce } from '../steps/weekly';
import { WeeklyContent } from '../steps/weekly-schema';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const NOW = new Date('2026-10-10T08:00:00Z'); // the Saturday after the week ending 2026-10-09

// A daily digest for `date` with the given desks, one or two points each.
async function daily(date: string, desks: Record<string, number> = { military: 2 }, importance = 8): Promise<number> {
  const [run] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('report', now(), now(), 'done') RETURNING id::int`;
  const item = {
    kind: 'news_article',
    source: 'rss:x',
    title: 'T',
    url: null,
    publishedAt: `${date}T01:00:00.000Z`,
    summary: 's',
    importance,
    scopes: ['country:IRN'],
  };
  const sections = Object.entries(desks).map(([desk, n]) => ({
    desk,
    label: desk[0]!.toUpperCase() + desk.slice(1),
    points: Array.from({ length: n }, (_, i) => ({
      id: `${desk}.${i + 1}`,
      headline: `${desk} ${date} ${i + 1}`,
      text: 'What happened.',
      items: ['1'],
    })),
  }));
  const content = {
    version: 1,
    date,
    window: { start: `${date}T00:00:00.000Z`, end: `${date}T06:00:00.000Z` },
    generatedAt: `${date}T07:00:00.000Z`,
    summary: 'd',
    top: [],
    sections,
    items: { '1': item },
    counts: { items: 1, points: 1, sections: sections.length },
  };
  const [d] = await sql<
    { id: number }[]
  >`INSERT INTO digests (date, run_id, content) VALUES (${date}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb) RETURNING id::int`;
  return d!.id;
}
const weeklies = async () => sql`SELECT id::int, week_end::text, content FROM weekly_digests`;

describe('weekly report', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('stores one valid report from the newest daily report of each day', async () => {
    const a = await daily('2026-10-07', { military: 2, ai: 1 });
    await daily('2026-10-08');
    const newest = await daily('2026-10-08'); // regenerated: only this one counts
    const out = await weeklyOnce('w1', { now: NOW });
    expect(out).toMatchObject({ status: 'done', days: 2, points: 5 }); // 3 from the 7th, 2 from the newest 8th
    const [w] = await weeklies();
    expect(w!.week_end).toBe('2026-10-09');
    const content = WeeklyContent.parse(w!.content); // validates every reference
    expect(content.days).toEqual([
      { date: '2026-10-07', digestId: a },
      { date: '2026-10-08', digestId: newest },
    ]);
    expect(content.summary).toBe('First sentence, with a source. Second sentence, with none.'); // the brief is rewritten with citations
    const military = content.sections.find((s) => s.desk === 'military')!;
    expect(military.storylines).toHaveLength(1); // the fake groups a desk's points into one storyline
    expect(military.storylines[0]!.dates).toEqual(['2026-10-07', '2026-10-08']);
    expect(military.storylines[0]!.points.map((p) => p.digestId)).toEqual([a, a, newest, newest]);
    expect((await sql`SELECT pipeline, status FROM runs WHERE pipeline = 'weekly'`)[0]).toMatchObject({
      pipeline: 'weekly',
      status: 'done',
    });
    expect(
      Number((await sql`SELECT sum(cost_usd)::float AS c FROM llm_spend WHERE stage = 'report'`)[0]!.c),
    ).toBeGreaterThan(0);
  });

  it('is due once the last day has a daily report, and not again once the week has one', async () => {
    expect(await weeklyDue(NOW)).toBe(false); // no daily report for the 9th yet
    await daily('2026-10-09');
    expect(await weeklyDue(NOW)).toBe(true);
    await weeklyOnce('w1', { now: NOW });
    expect(await weeklyDue(NOW)).toBe(false);
  });

  it('has nothing to do without daily reports', async () => {
    expect(await weeklyOnce('w1', { now: NOW })).toEqual({ status: 'nothing' });
  });

  it('a provider failure saves nothing; a bad answer falls back to one storyline per point', async () => {
    await daily('2026-10-09', { military: 2 });
    fake.failures = [new LlmError('OpenRouter 503', 'provider')];
    expect(await weeklyOnce('w1', { now: NOW })).toMatchObject({ status: 'failed' });
    expect(await weeklies()).toHaveLength(0);
    fake.failures = [new LlmError('Answer did not match weekly_section', 'answer')];
    expect(await weeklyOnce('w1', { now: NOW })).toMatchObject({ status: 'done', storylines: 2 });
  });

  it('says busy while another worker holds the lease', async () => {
    await daily('2026-10-09');
    await takeLease('weekly', 'someone-else', 60);
    expect(await weeklyOnce('w1', { now: NOW })).toEqual({ status: 'busy' });
  });

  it('puts the facts from the items on each storyline, and the highest severity first', async () => {
    await daily('2026-10-08', { military: 1 }, 6);
    await daily('2026-10-09', { military: 1, ai: 1 }, 9);
    await weeklyOnce('w1', { now: NOW });
    const content = WeeklyContent.parse((await weeklies())[0]!.content);
    const military = content.sections.find((s) => s.desk === 'military')!.storylines[0]!;
    expect(military).toMatchObject({
      severity: 9,
      regions: ['Iran'],
      sources: { news: 2, tweets: 0, reddit: 0, names: ['rss:x'] },
    });
    expect(content.sections[0]!.storylines[0]!.severity).toBe(9);
  });

  it('groups a desk bigger than one call by headline first, then writes each group', async () => {
    const saved = PIPELINE.weeklyPointsPerCall;
    PIPELINE.weeklyPointsPerCall = 3;
    try {
      await daily('2026-10-08', { military: 3 });
      await daily('2026-10-09', { military: 3 });
      const out = await weeklyOnce('w1', { now: NOW });
      expect(out).toMatchObject({ status: 'done', points: 6, storylines: 3 }); // the fake groups pairs of points
      const content = WeeklyContent.parse((await weeklies())[0]!.content);
      const storylines = content.sections[0]!.storylines;
      expect(storylines.map((s) => s.points.length)).toEqual([2, 2, 2]);
      expect(storylines[0]!.headline).toBe('A written storyline');
    } finally {
      PIPELINE.weeklyPointsPerCall = saved;
    }
  });

  it('writes the top storylines and the week in brief with a source for each sentence, and drops sources it was not offered', async () => {
    const id = await daily('2026-10-09', { military: 2 });
    await weeklyOnce('w1', { now: NOW });
    const content = WeeklyContent.parse((await weeklies())[0]!.content);
    const top = content.sections.flatMap((s) => s.storylines).find((l) => content.top.includes(l.id))!;
    expect(top.claims).toEqual([
      { text: 'First sentence, with a source.', sources: [`${id}/1`] }, // the unknown id s999 is gone
      { text: 'Second sentence, with none.', sources: [] },
    ]);
    expect(top.text).toBe('First sentence, with a source. Second sentence, with none.'); // the plain text stays in step with the claims
    expect(content.summaryClaims?.[0]).toEqual({ text: 'First sentence, with a source.', sources: [`${id}/1`] });
    expect(content.summary).toBe(content.summaryClaims!.map((c) => c.text).join(' '));
  });

  // A general weekly of an earlier week that had `n` storylines at severity 9.
  async function earlier(weekEnd: string, n: number): Promise<void> {
    const [run] = await sql<{ id: number }[]>`
      INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('weekly', now(), now(), 'done') RETURNING id::int`;
    const content = {
      sections: [
        {
          desk: 'military',
          storylines: Array.from({ length: n }, (_, i) => ({ id: `military.${i + 1}`, severity: 9 })),
        },
      ],
    };
    await sql`INSERT INTO weekly_digests (week_end, run_id, content) VALUES (${weekEnd}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb)`;
  }
  const SIX_DESKS = { military: 1, ai: 1, bio: 1, nuclear: 1, cyber: 1, economy: 1 }; // the fake writes one storyline per desk

  it('the top is longer in a heavy week, against the weeks before, and never under the minimum in a quiet one', async () => {
    const saved = PIPELINE.weeklyTop;
    PIPELINE.weeklyTop = { ...saved, base: 3, min: 3 }; // the real rule (base 10, minimum 8) on a scale six storylines can show
    try {
      await daily('2026-10-09', SIX_DESKS, 9); // 6 storylines at 9 this week
      await earlier('2026-09-25', 3);
      await earlier('2026-10-02', 3); // usually 3: this week is twice as heavy, so twice the usual 3 go in the top
      await weeklyOnce('w1', { now: NOW });
      await earlier('2026-09-25', 12);
      await earlier('2026-10-02', 12); // the newest report of each earlier week now says 12: half as heavy would be 2, the minimum is 3
      await weeklyOnce('w1', { now: NOW });
      const [heavy, quiet] = (
        await sql`SELECT content FROM weekly_digests WHERE week_end = '2026-10-09' ORDER BY id`
      ).map((r) => WeeklyContent.parse(r.content));
      expect(heavy!.top).toHaveLength(6);
      expect(quiet!.top).toHaveLength(3);
    } finally {
      PIPELINE.weeklyTop = saved;
    }
  });

  it('with no earlier week the top is up to 10, chosen at the bar when enough storylines reach it', async () => {
    await daily('2026-10-08', { military: 1, ai: 1 }, 9);
    await daily('2026-10-09', { bio: 1, nuclear: 1, cyber: 1 }, 8);
    await weeklyOnce('w1', { now: NOW });
    const content = WeeklyContent.parse((await weeklies())[0]!.content);
    expect(content.top).toHaveLength(5); // only 2 are at 9, fewer than 10, so the others may be chosen too
  });

  it('keeps the plain text when the cited answer is unusable', async () => {
    await daily('2026-10-09', { military: 2 });
    // calls in order: map (1 desk), summary, one cited storyline, brief. The cited call fails with a bad answer.
    fake.failures = [null, null, new LlmError('Answer did not match weekly_cited_storyline', 'answer')];
    expect(await weeklyOnce('w1', { now: NOW })).toMatchObject({ status: 'done' });
    const content = WeeklyContent.parse((await weeklies())[0]!.content);
    const top = content.sections.flatMap((s) => s.storylines).find((l) => content.top.includes(l.id))!;
    expect(top.claims).toBeUndefined();
    expect(top.text).toBe('How it went.');
  });
});
