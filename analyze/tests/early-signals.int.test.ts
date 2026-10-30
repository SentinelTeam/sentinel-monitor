// The daily early-signals slice (analyze/steps/early-signals.ts), on a real database and the fake model.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { seedQueue, seedRedditThread } from '../../test/analysis';
import { resetData } from '../../test/db';
import { calls, fake, resetFake } from '../../test/fake-llm';
import { SIGNALS } from '../config';
import { LlmError } from '../lib/llm-error';
import { cleanLeads, dueDays, earlySignalsOnce, forgetSkipped } from '../steps/early-signals';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const NOW = new Date('2026-10-20T10:00:00Z'); // the report's hour has passed: 2026-10-19 and 2026-10-18 are due
const LONG = 'A comment long enough to count as one, about something that happened this morning in town.';
const tune = SIGNALS as { minComments: number };
const was = SIGNALS.minComments;

// A country community with n comments on one day, published at noon that day. Returns the comment ids.
async function community(country: string, day: string, n: number, name = 'brasil'): Promise<number[]> {
  const t = await seedRedditThread({
    postState: 'rejected_1',
    subreddit: name,
    comments: Array.from({ length: n }, (_, i) => ({ text: `${LONG} ${i}`, state: 'rejected_1' })),
  });
  await sql`UPDATE reddit_subreddits SET scopes = ARRAY[${`country:${country}`}]::text[] WHERE name = ${name}`;
  await sql`UPDATE reddit_comments SET published_at = ${`${day}T12:00:00Z`}::timestamptz WHERE id = ANY(${t.commentIds}::bigint[])`;
  return t.commentIds;
}
const runs = () =>
  sql<{ country: string; day: string; model: string; comments: number; shown: number; leads: number }[]>`
    SELECT country, day::text, model, comments, shown, leads FROM country_lead_runs ORDER BY country, day`;
const leads = () =>
  sql<
    {
      country: string;
      day: string;
      headline: string;
      importance: number;
      coverage: string;
      comment_ids: string[];
      related_item_ids: string[];
    }[]
  >`
    SELECT country, day::text, headline, importance, coverage, comment_ids, related_item_ids FROM country_leads ORDER BY id`;
const lead = (over: object) => ({
  headline: 'Something happened',
  summary: 'Commenters say it did.',
  why_it_matters: 'It might matter.',
  importance: 6,
  confidence: 'medium',
  coverage: 'new',
  related_item_ids: [],
  comment_ids: [],
  ...over,
});
const drain = async () => {
  let n = 0;
  while ((await earlySignalsOnce(undefined, NOW)) > 0) n++;
  return n;
};

describe('dueDays', () => {
  it('are the days that have ended and whose report hour has passed, newest first', () => {
    expect(dueDays(new Date('2026-10-20T07:00:00Z'))).toEqual(['2026-10-19', '2026-10-18']);
    expect(dueDays(new Date('2026-10-20T05:00:00Z'))).toEqual(['2026-10-18', '2026-10-17']); // yesterday is not done until 06:00
  });
});

describe('earlySignalsOnce', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
    forgetSkipped();
    tune.minComments = 3;
  });
  afterEach(() => {
    tune.minComments = was;
  });

  it('writes the leads of a window with the ids it was shown, marks the quiet day, and looks at nothing twice', async () => {
    const ids = await community('BRA', '2026-10-19', 4);
    const [kept] = await seedQueue(1, 'ready');
    await sql`UPDATE analyzable_items SET summary = 'The runoff is on Sunday.', importance = 7, scopes = ARRAY['country:BRA'], enqueued_at = '2026-10-19T08:00:00Z' WHERE id = ${kept!}`;
    fake.signals = (_u, shown) => [
      lead({
        headline: 'A related one',
        coverage: 'related',
        related_item_ids: [kept!, 999999],
        comment_ids: [shown[0]!, 424242],
        importance: 7.4,
      }),
      lead({ headline: 'Already in the report', coverage: 'covered', comment_ids: [shown[1]!] }),
      lead({ headline: 'Only invented evidence', comment_ids: [424242] }),
    ];
    expect(await drain()).toBe(2); // 19 Oct has comments; 18 Oct has none: marked, no model
    expect(calls.early_signal_leads).toBe(1);
    expect(await leads()).toEqual([
      expect.objectContaining({
        country: 'BRA',
        day: '2026-10-19',
        headline: 'A related one',
        importance: 7,
        coverage: 'related',
        related_item_ids: [String(kept!)], // 999999 was not shown to the model
      }),
    ]);
    const l = (await leads())[0]!;
    expect(l.comment_ids).toHaveLength(1); // the invented id is gone
    expect(ids.map(String)).toContain(l.comment_ids[0]);
    expect(await runs()).toEqual([
      { country: 'BRA', day: '2026-10-18', model: '', comments: 0, shown: 0, leads: 0 },
      { country: 'BRA', day: '2026-10-19', model: expect.stringContaining('/'), comments: 4, shown: 4, leads: 1 },
    ]);
    const [{ n }] = (await sql`SELECT count(*)::int AS n FROM llm_spend WHERE stage = 'signals'`) as unknown as [
      { n: number },
    ];
    expect(n).toBe(1);
    expect(await earlySignalsOnce(undefined, NOW)).toBe(0); // both windows are done
    expect(calls.early_signal_leads).toBe(1);
  });

  it('does not look at a window with too few comments, and shows the kept items of the country to the model', async () => {
    await community('CHL', '2026-10-19', 2, 'chile');
    expect(await drain()).toBe(2);
    expect(calls.early_signal_leads ?? 0).toBe(0);
    expect((await runs()).every((r) => r.model === '' && r.leads === 0)).toBe(true);
  });

  it('sets a bad answer aside and saves nothing; the provider failing is thrown', async () => {
    await community('BRA', '2026-10-19', 4);
    fake.failures = [new LlmError('not json', 'answer')];
    expect(await earlySignalsOnce(undefined, NOW)).toBe(0);
    expect(await runs()).toEqual([]);
    forgetSkipped();
    fake.failures = [new LlmError('down', 'provider')];
    await expect(earlySignalsOnce(undefined, NOW)).rejects.toThrow('down');
    expect(await runs()).toEqual([]);
  });

  it('makes a day again with the same prompt: its leads are replaced, not added', async () => {
    const ids = await community('BRA', '2026-10-19', 4);
    fake.signals = (_u, shown) => [lead({ comment_ids: [shown[0]!] })];
    await drain();
    await sql`DELETE FROM country_lead_runs WHERE day = '2026-10-19'`;
    forgetSkipped();
    await drain();
    expect(await leads()).toHaveLength(1);
    expect(ids.length).toBe(4);
  });
});

describe('cleanLeads', () => {
  it('keeps at most the prompt limit, rounds and bounds the importance', () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      lead({ headline: `h${i}`, comment_ids: [1], importance: 14 }),
    ) as never;
    const out = cleanLeads(many, new Set([1]), new Set());
    expect(out).toHaveLength(SIGNALS.maxLeads);
    expect(out[0]!.importance).toBe(10);
  });
});
