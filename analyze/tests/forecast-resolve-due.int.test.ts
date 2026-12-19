// Resolving the due questions against a real database, with a scripted resolver: which questions are settled, what is stored, and when.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import type { Reading, Resolved, ToResolve } from '../forecast/resolve';
import { type Resolver, RESOLVE_DUE, resolveDueOnce } from '../forecast/resolve-due';

const NOW = new Date('2027-01-21T09:00:00Z');

async function run(backfilled = false): Promise<number> {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('weekly', now(), now(), 'done') RETURNING id::int`;
  const [w] = await sql<{ id: number }[]>`
    INSERT INTO weekly_digests (week_end, run_id, content) VALUES ('2026-12-11', ${r!.id}, '{}'::jsonb) RETURNING id::int`;
  const [f] = await sql<{ id: number }[]>`
    INSERT INTO forecast_runs (weekly_digest_id, status, backfilled, model) VALUES (${w!.id}, 'done', ${backfilled}, 'm')
    RETURNING id::int`;
  return f!.id;
}
async function question(
  runId: number,
  title: string,
  over: { kept?: boolean; deadline?: string } = {},
): Promise<number> {
  const [q] = await sql<{ id: number }[]>`
    INSERT INTO forecast_questions (run_id, storyline_id, storyline_headline, origin, title, background, window_start, deadline,
      resolution, sources, used, problems, kept, text_hash)
    VALUES (${runId}, 'military.1', 'A storyline', 'pipeline', ${title}, 'The background, which no reader may see.', '2026-12-18',
      ${over.deadline ?? '2027-01-20'}, 'Yes if it happens. No otherwise.', ${JSON.stringify([{ name: 'Reuters', url: null }])}::jsonb,
      '[]'::jsonb, '[]'::jsonb, ${over.kept ?? true}, ${`hash of ${title}`})
    RETURNING id::int`;
  return q!.id;
}
const reading = (outcome: Reading['outcome']): Reading => ({
  outcome,
  evidence: [{ url: 'https://example.org/a', quote: 'It happened.', date: '2027-01-10' }],
  explanation: 'Because.',
  weaknesses: 'None found.',
  searches: ['it happened'],
});
const agreed = (outcome: Reading['outcome']): Resolved => ({
  outcome,
  agreed: true,
  readings: [reading(outcome), reading(outcome), reading(outcome)],
});
// A resolver that gives every question this resolution, and keeps what it was asked.
const scripted =
  (resolved: Resolved, asked: ToResolve[] = []): Resolver =>
  async (q) => {
    asked.push(q);
    return { resolved, costUsd: 0.25 };
  };
const stored = () =>
  sql<
    {
      questionId: number;
      outcome: string;
      agreed: boolean;
      readings: unknown[];
      decision: unknown;
      deciderModel: string | null;
      costUsd: number;
    }[]
  >`
    SELECT question_id::int AS "questionId", outcome, agreed, readings, decision, decider_model AS "deciderModel", cost_usd::float8 AS "costUsd"
    FROM question_resolutions ORDER BY id`;

describe('resolveDueOnce', () => {
  beforeEach(resetData);

  it('stores the outcome of a question whose deadline is over, with every reading', async () => {
    const id = await question(await run(), 'Will it happen?');
    const asked: ToResolve[] = [];
    const out = await resolveDueOnce({ resolver: scripted(agreed('yes'), asked), now: NOW });
    expect(out).toMatchObject({
      status: 'done',
      due: 1,
      stored: 1,
      failed: 0,
      yes: 1,
      no: 0,
      cantTell: 0,
      costUsd: 0.25,
    });
    expect(await stored()).toEqual([
      {
        questionId: id,
        outcome: 'yes',
        agreed: true,
        readings: [reading('yes'), reading('yes'), reading('yes')],
        decision: null,
        deciderModel: null,
        costUsd: 0.25,
      },
    ]);
    // What the resolver is told: the title, the window, the rule and the sources. Nothing else of the question.
    expect(asked).toEqual([
      {
        title: 'Will it happen?',
        start: '2026-12-18',
        deadline: '2027-01-20',
        resolution: 'Yes if it happens. No otherwise.',
        sources: [{ name: 'Reuters', url: null }],
      },
    ]);
  });

  it('leaves alone a question whose deadline is today or later', async () => {
    const r = await run();
    await question(r, 'Due today', { deadline: '2027-01-21' });
    await question(r, 'Due later', { deadline: '2027-02-15' });
    expect(await resolveDueOnce({ resolver: scripted(agreed('yes')), now: NOW })).toEqual({ status: 'nothing' });
  });

  it('leaves alone a question that was not kept, and the questions of a backfilled run', async () => {
    await question(await run(), 'Dropped by the verifier', { kept: false });
    await question(await run(true), 'From a backfilled run');
    expect(await resolveDueOnce({ resolver: scripted(agreed('yes')), now: NOW })).toEqual({ status: 'nothing' });
  });

  it('does nothing the second time: a question is resolved once', async () => {
    await question(await run(), 'Will it happen?');
    await resolveDueOnce({ resolver: scripted(agreed('no')), now: NOW });
    expect(await resolveDueOnce({ resolver: scripted(agreed('yes')), now: NOW })).toEqual({ status: 'nothing' });
    expect((await stored()).map((r) => r.outcome)).toEqual(['no']);
  });

  it("stores the decider's reading and its model when the readers did not agree", async () => {
    await question(await run(), 'Will it happen?');
    const resolved: Resolved = {
      outcome: 'no',
      agreed: false,
      readings: [reading('yes'), reading('no'), { error: 'fetch failed' }],
      decision: reading('no'),
    };
    await resolveDueOnce({ resolver: scripted(resolved), now: NOW });
    const [row] = await stored();
    expect(row).toMatchObject({ outcome: 'no', agreed: false, decision: reading('no') });
    expect(row!.deciderModel).toBeTruthy();
    expect(row!.readings[2]).toEqual({ error: 'fetch failed' });
  });

  it('does not store a question whose decider failed, so the next run tries it again', async () => {
    await question(await run(), 'Will it happen?');
    const broken: Resolved = {
      outcome: 'cant_tell',
      agreed: false,
      readings: [reading('yes'), reading('no'), reading('yes')],
      decision: { error: 'no usable answer' },
    };
    expect(await resolveDueOnce({ resolver: scripted(broken), now: NOW })).toMatchObject({ stored: 0, failed: 1 });
    expect(await stored()).toEqual([]);
    expect(await resolveDueOnce({ resolver: scripted(agreed('yes')), now: NOW })).toMatchObject({ stored: 1 });
  });

  it('goes on with the other questions when one breaks', async () => {
    const r = await run();
    await question(r, 'Breaks');
    const second = await question(r, 'Works');
    const resolver: Resolver = async (q) => {
      if (q.title === 'Breaks') throw new Error('boom');
      return { resolved: agreed('yes'), costUsd: 0.1 };
    };
    expect(await resolveDueOnce({ resolver, now: NOW })).toMatchObject({ due: 2, stored: 1, failed: 1 });
    expect((await stored()).map((x) => x.questionId)).toEqual([second]);
  });

  it('takes the oldest deadlines first, and no more than its limit', async () => {
    const r = await run();
    await question(r, 'Newer', { deadline: '2027-01-15' });
    const older = await question(r, 'Older', { deadline: '2027-01-05' });
    expect(await resolveDueOnce({ resolver: scripted(agreed('yes')), now: NOW, max: 1 })).toMatchObject({ due: 1 });
    expect((await stored()).map((x) => x.questionId)).toEqual([older]);
    expect(RESOLVE_DUE.perRun).toBeGreaterThan(1);
  });

  it('does nothing when the budget of the day is used up', async () => {
    await question(await run(), 'Will it happen?');
    await sql`INSERT INTO llm_spend (stage, model, cost_usd, input_tokens, output_tokens) VALUES ('stage1', 'm', 5, 0, 0)`;
    expect(await resolveDueOnce({ resolver: scripted(agreed('yes')), now: NOW, dailyCapUsd: 5 })).toEqual({
      status: 'over-budget',
    });
    expect(await stored()).toEqual([]);
  });
});
