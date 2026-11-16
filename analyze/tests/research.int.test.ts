// A research run from the worker's side (researchOnce) on a real database, with a scripted model and fake tools: the row's states, the trace
// appended as it goes, the money in the ledger and on the row, cancelling, a taken-over run, bad answers.
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { LlmError } from '../lib/llm-error';
import type { ToolCall, ToolTurn } from '../lib/openrouter';
import type { LoopDeps } from '../research/loop';
import { type Overrides, researchOnce } from '../research/worker';
import { defineTool } from '../research/tools';

type Step = { content?: string; calls?: { name: string; arguments: unknown }[] };
const asTurn = (s: Step): ToolTurn => {
  const toolCalls: ToolCall[] = (s.calls ?? []).map((c, i) => ({
    id: `c${i}${Math.random().toString(36).slice(2, 6)}`,
    name: c.name,
    arguments: JSON.stringify(c.arguments),
  }));
  return {
    content: s.content ?? null,
    toolCalls,
    message: { role: 'assistant', content: s.content ?? null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
  };
};

// A scripted model: `main` and `searcher` are the turns each role gives, in order; every turn costs `cost`.
function scripted(main: (Step | Error)[], searcher: (Step | Error)[] = [], cost = 0.01): Overrides {
  const q = { orchestrator: [...main], searcher: [...searcher] };
  const turn: LoopDeps['turn'] = async (role, o) => {
    const next = q[role].shift();
    if (!next) throw new Error(`no more ${role} turns scripted`);
    if (next instanceof Error) throw next;
    await o.onUsage?.({ costUsd: cost, inputTokens: 10, outputTokens: 5 });
    return asTurn(next);
  };
  return {
    turn,
    prompts: { orchestrator: 'ORCH', searcher: 'SEARCH' },
    makeTools: (evidence) => [
      defineTool({
        name: 'search_items',
        description: 's',
        parameters: z.object({ query: z.string().min(3) }),
        example: '{}',
        async run({ query }) {
          evidence.items.set('n1', {
            key: 'n1',
            kind: 'news_article',
            source: 'rss:test',
            title: query,
            summary: 'S',
            url: null,
            discussionUrl: null,
            publishedAt: '2026-11-10T00:00:00.000Z',
            lang: 'en',
            similarity: 0.7,
            copies: 1,
          });
          return '[n1] news\nSUMMARY: S';
        },
      }),
    ],
  };
}

const delegate = { name: 'delegate', arguments: { sub_question: 'Something specific to look up' } };
const makeRun = async (cap = 0.25) => {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO research_runs (question, days, cap_usd) VALUES ('What happened with the METR report?', 7, ${cap}) RETURNING id::int`;
  return r!.id;
};
const row = async (id: number) =>
  (
    await sql<
      {
        status: string;
        partial: boolean;
        cost: string;
        attempts: number;
        error: string | null;
        steps: { kind: string }[];
        report: { text: string; items: { cited: boolean }[] } | null;
        lease_owner: string | null;
      }[]
    >`SELECT status, partial, cost_usd::text AS cost, attempts::int, error, steps, report, lease_owner FROM research_runs WHERE id = ${id}`
  )[0]!;

describe('researchOnce', () => {
  beforeEach(resetData);

  it('nothing queued is nothing to do', async () => {
    expect(await researchOnce('w1', undefined, scripted([]))).toBe(0);
  });

  it('a run is claimed, worked, and finished: the trace, the report, the cost on the row and in the ledger', async () => {
    const id = await makeRun();
    const m = scripted(
      [{ content: 'Plan.', calls: [delegate] }, { content: 'Report [n1] [n77].' }],
      [{ calls: [{ name: 'search_items', arguments: { query: 'metr' } }] }, { content: 'Found [n1].' }],
    );
    expect(await researchOnce('w1', undefined, m)).toBe(1);
    const r = await row(id);
    expect(r).toMatchObject({ status: 'done', partial: false, attempts: 0, error: null, lease_owner: null });
    expect(r.steps.map((s) => s.kind)).toEqual([
      'start',
      'model', // the main model's turn: the plan and one delegation
      'plan',
      'delegate',
      'model', // the searcher's turn: one tool call
      'tool',
      'model', // the searcher's findings
      'findings',
      'model', // the main model's report
      'report',
    ]);
    expect(r.report!.text).toBe('Report [n1].'); // [n77] was never retrieved: taken out
    expect(r.report!.items.map((i) => i.cited)).toEqual([true]);
    expect(Number(r.cost)).toBeCloseTo(0.04, 6); // 4 model turns at 0.01: main, searcher twice, main
    const [ledger] = await sql<
      { n: number; usd: string }[]
    >`SELECT count(*)::int AS n, sum(cost_usd)::text AS usd FROM llm_spend WHERE stage = 'research'`;
    expect(ledger!.n).toBe(4);
    expect(Number(ledger!.usd)).toBeCloseTo(0.04, 6);
  });

  it('the trace is on the row while the run is still going (the page reads it)', async () => {
    const id = await makeRun();
    const seen: number[] = [];
    const m = scripted([{ calls: [delegate] }, { content: 'Report.' }], [{ content: 'Found.' }]);
    const inner = m.turn!;
    m.turn = async (role, o) => {
      seen.push((await row(id)).steps.length);
      return inner(role, o);
    };
    await researchOnce('w1', undefined, m);
    // before the first turn: 'start' is written first? no: the first turn is asked after start is emitted
    expect(seen[0]).toBe(1);
    expect(seen.at(-1)!).toBeGreaterThan(seen[0]!);
  });

  it('cancelled while it works: the run stays cancelled, no report, what was spent is kept', async () => {
    const id = await makeRun();
    const m = scripted(
      [{ calls: [delegate] }, { content: 'never' }],
      [{ calls: [{ name: 'search_items', arguments: { query: 'metr' } }] }, { content: 'f' }],
    );
    const inner = m.turn!;
    m.turn = async (role, o) => {
      const t = await inner(role, o);
      if (role === 'searcher')
        await sql`UPDATE research_runs SET status = 'cancelled', finished_at = now() WHERE id = ${id}`; // the API cancels it
      return t;
    };
    await researchOnce('w1', undefined, m);
    const r = await row(id);
    expect(r.status).toBe('cancelled');
    expect(r.report).toBeNull();
    expect(Number(r.cost)).toBeGreaterThan(0);
  });

  it('an unusable answer counts an attempt; three in a row fail the run; the provider failing counts nothing', async () => {
    const id = await makeRun();
    const bad = () => scripted([new LlmError('Answer did not match', 'answer')]);
    await researchOnce('w1', undefined, bad());
    expect(await row(id)).toMatchObject({ status: 'working', attempts: 1, lease_owner: null });
    await sql`UPDATE research_runs SET lease_expires_at = now() - interval '1 second' WHERE id = ${id}`;
    await researchOnce('w1', undefined, bad());
    await sql`UPDATE research_runs SET lease_expires_at = now() - interval '1 second' WHERE id = ${id}`;
    await researchOnce('w1', undefined, bad());
    expect(await row(id)).toMatchObject({ status: 'failed', attempts: 3 });

    const id2 = await makeRun();
    await expect(researchOnce('w1', undefined, scripted([new LlmError('OpenRouter 503', 'provider')]))).rejects.toThrow(
      '503',
    );
    expect(await row(id2)).toMatchObject({ attempts: 0, lease_owner: null });
  });

  it('a run whose worker died is taken over, starts again, and what the first attempt spent comes off the cap', async () => {
    const id = await makeRun(0.1);
    await sql`UPDATE research_runs SET status = 'working', lease_owner = 'dead', lease_expires_at = now() - interval '1 minute',
              cost_usd = 0.06, steps = '[{"kind":"start"},{"kind":"plan"}]'::jsonb WHERE id = ${id}`;
    const m = scripted([{ content: 'Plan.', calls: [delegate] }, { content: 'Report.' }], [{ content: 'Found.' }]);
    await researchOnce('w2', undefined, m);
    const r = await row(id);
    expect(r.status).toBe('done');
    expect(r.steps[0]!.kind).toBe('start');
    expect(r.steps.filter((s) => s.kind === 'start')).toHaveLength(1); // the old trace was cleared
    expect(Number(r.cost)).toBeCloseTo(0.09, 6); // 0.06 before + 3 turns
  });

  it('a run whose cap was used up by earlier attempts fails, without calling the model', async () => {
    const id = await makeRun(0.1);
    await sql`UPDATE research_runs SET cost_usd = 0.09 WHERE id = ${id}`;
    await researchOnce('w1', undefined, scripted([]));
    expect(await row(id)).toMatchObject({ status: 'failed', error: expect.stringContaining('used up the cap') });
  });

  it('nothing is claimed when the day’s budget is spent', async () => {
    await makeRun();
    await sql`INSERT INTO llm_spend (stage, model, cost_usd, input_tokens, output_tokens) VALUES ('stage1', 'm', 5, 1, 1)`;
    expect(await researchOnce('w1', 5, scripted([]))).toBe(0);
  });
});
