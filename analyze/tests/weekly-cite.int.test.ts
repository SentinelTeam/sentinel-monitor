import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { fake, resetFake } from '../../test/fake-llm';
import { takeLease } from '../lib/queue';
import { citeWeekly } from '../steps/weekly-cite';
import { weeklyOnce } from '../steps/weekly';
import { WeeklyContent } from '../steps/weekly-schema';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const NOW = new Date('2026-10-10T08:00:00Z');

async function daily(date: string): Promise<number> {
  const [run] = await sql<
    { id: number }[]
  >`INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('report', now(), now(), 'done') RETURNING id::int`;
  const item = {
    kind: 'news_article',
    source: 'rss:x',
    title: 'T',
    url: null,
    publishedAt: `${date}T01:00:00.000Z`,
    summary: 's',
    importance: 8,
    scopes: ['country:IRN'],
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
        points: [{ id: 'military.1', headline: 'A point', text: 'What happened.', items: ['1'] }],
      },
    ],
    items: { '1': item },
    counts: { items: 1, points: 1, sections: 1 },
  };
  const [d] = await sql<
    { id: number }[]
  >`INSERT INTO digests (date, run_id, content) VALUES (${date}::date, ${run!.id}, ${JSON.stringify(content)}::jsonb) RETURNING id::int`;
  return d!.id;
}
const weeklies = async () => sql`SELECT id::int, content FROM weekly_digests ORDER BY id`;

// A weekly as the job made it before citations existed: the same report without claims and with the plain summary.
async function weeklyWithoutCitations(): Promise<number> {
  await weeklyOnce('w1', { now: NOW });
  const [w] = await weeklies();
  const content = WeeklyContent.parse(w!.content);
  const plain = {
    ...content,
    summary: 'The plain summary.',
    summaryClaims: undefined,
    sections: content.sections.map((s) => ({
      ...s,
      storylines: s.storylines.map((l) => ({ ...l, text: 'Plain text.', claims: undefined })),
    })),
  };
  await sql`UPDATE weekly_digests SET content = ${JSON.stringify(plain)}::jsonb WHERE id = ${w!.id}`;
  return w!.id;
}

describe('adding citations to a stored weekly', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('stores one more row with the claims, and leaves the first row as it was', async () => {
    const digestId = await daily('2026-10-09');
    const first = await weeklyWithoutCitations();
    const out = await citeWeekly('c1', { weeklyId: first });
    expect(out).toMatchObject({ status: 'done', storylines: 1, brief: true });
    const rows = await weeklies();
    expect(rows).toHaveLength(2);
    expect((rows[0]!.content as { summary: string }).summary).toBe('The plain summary.'); // untouched
    const content = WeeklyContent.parse(rows[1]!.content);
    expect(content.summary).toBe('First sentence, with a source. Second sentence, with none.');
    expect(content.summaryClaims?.[0]).toEqual({ text: 'First sentence, with a source.', sources: [`${digestId}/1`] });
    const top = content.sections.flatMap((s) => s.storylines).find((l) => content.top.includes(l.id))!;
    expect(top.claims).toHaveLength(2);
    expect(top.severity).toBe(8); // everything else is as it was
    expect(content.counts).toEqual(WeeklyContent.parse((await weeklies())[0]!.content).counts);
  });

  it('a dry run makes and returns the claims and stores nothing', async () => {
    await daily('2026-10-09');
    await weeklyWithoutCitations();
    const out = await citeWeekly('c1', { dryRun: true });
    expect(out).toMatchObject({ status: 'dry-run', storylines: 1, brief: true });
    expect(await weeklies()).toHaveLength(1);
  });

  it('says not-found without a weekly, and busy while another job holds the lease', async () => {
    expect(await citeWeekly('c1')).toEqual({ status: 'not-found' });
    await daily('2026-10-09');
    await weeklyWithoutCitations();
    await takeLease('weekly', 'someone-else', 60);
    expect(await citeWeekly('c1')).toEqual({ status: 'busy' });
  });

  it('finds the newest weekly of a week by its date', async () => {
    await daily('2026-10-09');
    await weeklyWithoutCitations();
    expect(await citeWeekly('c1', { weekEnd: '2026-10-09', dryRun: true })).toMatchObject({ status: 'dry-run' });
    expect(await citeWeekly('c1', { weekEnd: '2026-01-01', dryRun: true })).toEqual({ status: 'not-found' });
    void fake;
  });
});
