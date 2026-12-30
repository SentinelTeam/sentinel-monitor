// A research run from the worker's side (researchOnce) on a real database, with a scripted model and fake tools: the row's states, the trace
// appended as it goes, the money in the ledger and on the row, cancelling, a taken-over run, bad answers.
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { LlmError } from '../lib/llm-error';
import { dbResearch } from '../../api/research/store';
import { RESEARCH } from '../config';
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

const delegate = {
  name: 'delegate',
  arguments: { sub_question: 'Something specific to look up', why: 'Nothing is known about it yet' },
};
const makeRun = async (cap: number | null = 0.25) => {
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
      'round', // round 1 starts
      'model', // the main model's turn: the plan and one delegation
      'plan',
      'delegate',
      'model', // the searcher's turn: one tool call
      'tool',
      'model', // the searcher's findings
      'findings',
      'round', // round 2 starts: the main model writes the report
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
    // before the first turn the trace already has 'start' and 'round'
    expect(seen[0]).toBe(2);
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

  it('a run with no money limit is worked whatever the earlier attempts spent', async () => {
    const id = await makeRun(null);
    await sql`UPDATE research_runs SET cost_usd = 12 WHERE id = ${id}`;
    const m = scripted([{ content: 'Plan.', calls: [delegate] }, { content: 'Report.' }], [{ content: 'Found.' }]);
    expect(await researchOnce('w1', undefined, m)).toBe(1);
    expect(await row(id)).toMatchObject({ status: 'done', partial: false, error: null });
  });

  it('nothing is claimed when the day’s budget is spent', async () => {
    await makeRun();
    await sql`INSERT INTO llm_spend (stage, model, cost_usd, input_tokens, output_tokens) VALUES ('stage1', 'm', 5, 1, 1)`;
    expect(await researchOnce('w1', 5, scripted([]))).toBe(0);
  });
});

// ── sessions: a supervised run waits after every round and carries on when a person says so ──────────────────────────────────────────
const makeSession = async () => {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO research_runs (question, days, cap_usd, mode, created_by, created_by_name)
    VALUES ('What happened with the METR report?', 7, 0.25, 'supervised', 'ana@example.org', 'Ana Ruiz') RETURNING id::int`;
  return r!.id;
};
const ana = { email: 'ana@example.org', name: 'Ana Ruiz', admin: false };
const sessionRow = async (id: number) =>
  (
    await sql<
      {
        status: string;
        round: number;
        state: {
          leads: { id: string; suggestion: string; matters?: string; howToCheck?: string }[];
          round: number;
        } | null;
        error: string | null;
        waiting_since: string | null;
        lease_owner: string | null;
      }[]
    >`SELECT status, round::int, state, error, waiting_since::text, lease_owner FROM research_runs WHERE id = ${id}`
  )[0]!;
const commandRows = async (id: number) =>
  sql<{ kind: string; actor: string; applied: boolean; error: string | null }[]>`
    SELECT kind, actor, applied_at IS NOT NULL AS applied, error FROM research_commands WHERE run_id = ${id} ORDER BY id`;
const withLeads =
  '- People discuss it [n1].\nWorth following: a commenter says the eval changed quietly [n1].\nWorth following: METR funders and their ties to labs.';
const judged = JSON.stringify([
  { id: 'L1', matters: 'it matters', check: 'look it up' },
  { id: 'L2', matters: 'side issue', check: 'look it up' },
]);

describe('a supervised session in the worker', () => {
  beforeEach(resetData);

  it('does a round, waits (saving its state and the leads), and is not claimed again until a person asks it to go on', async () => {
    const id = await makeSession();
    const m = scripted(
      [{ content: 'Plan.', calls: [delegate] }, { content: judged }, { content: '## Answer so far\nIt is discussed.' }],
      [{ content: withLeads }],
    );
    expect(await researchOnce('w1', undefined, m)).toBe(1);
    const r = await sessionRow(id);
    expect(r).toMatchObject({ status: 'waiting', round: 1, error: null, lease_owner: null });
    expect(r.waiting_since).not.toBeNull();
    expect(r.state!.leads.map((l) => [l.id, l.matters, l.howToCheck])).toEqual([
      ['L1', 'it matters', 'look it up'],
      ['L2', 'side issue', 'look it up'],
    ]);
    // waiting costs nothing and holds nothing: a worker looking for work finds none
    expect(await researchOnce('w1', undefined, scripted([]))).toBe(0);
    // choices alone do not wake it
    await dbResearch.command(id, ana, { kind: 'lead_choice', lead: 'L1', choice: 'follow' });
    expect(await researchOnce('w1', undefined, scripted([]))).toBe(0);
    expect((await row(id)).steps.map((s) => s.kind)).toContain('leads');
  });

  it('goes on when told: the choices reach the main model, the commands are applied only once the round is saved, and it waits again', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nIt is discussed.' }],
        [{ content: withLeads }],
      ),
    );
    await dbResearch.command(id, ana, { kind: 'lead_choice', lead: 'L1', choice: 'drop' });
    await dbResearch.command(id, ana, { kind: 'lead_choice', lead: 'L2', choice: 'follow' });
    await dbResearch.command(id, ana, { kind: 'continue' });
    expect((await commandRows(id)).every((c) => !c.applied)).toBe(true);

    const m = scripted(
      [{ content: 'Checking.', calls: [delegate] }, { content: '## Answer so far\nChecked.' }],
      [{ content: 'Nothing found about it.' }],
    );
    const seenByMain: string[] = [];
    const inner = m.turn!;
    m.turn = async (role, o) => {
      if (role === 'orchestrator') seenByMain.push(JSON.stringify(o.messages.at(-1)));
      // while the second round runs, the commands are still waiting: a worker that died now would find them again
      if (role === 'searcher') expect((await commandRows(id)).every((c) => !c.applied)).toBe(true);
      return inner(role, o);
    };
    expect(await researchOnce('w2', undefined, m)).toBe(1);
    expect(seenByMain[0]).toContain('DROPPED these');
    expect(seenByMain[0]).toContain('L1: a commenter says the eval changed quietly');
    expect(seenByMain[0]).toContain('FOLLOW these');
    expect(await sessionRow(id)).toMatchObject({ status: 'waiting', round: 2 });
    expect((await commandRows(id)).map((c) => [c.kind, c.actor, c.applied])).toEqual([
      ['lead_choice', 'ana@example.org', true],
      ['lead_choice', 'ana@example.org', true],
      ['continue', 'ana@example.org', true],
    ]);
    // the trace goes on from round 1: one start, two rounds
    const kinds = (await row(id)).steps.map((s) => s.kind);
    expect(kinds.filter((k) => k === 'start')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'round')).toHaveLength(2);
  });

  it('a round that started and did not finish is taken out of the trace when it runs again', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nIt is discussed.' }],
        [{ content: withLeads }],
      ),
    );
    // A second round began (its worker died, or its save failed): the trace has its first events, the state is still that of round 1.
    const at = new Date().toISOString();
    const left = [
      { at, spent: 0, kind: 'round', round: 2 },
      { at, spent: 0, kind: 'plan', text: 'A plan that came to nothing.' },
    ];
    await sql`UPDATE research_runs SET steps = steps || ${JSON.stringify(left)}::jsonb WHERE id = ${id}`;
    await dbResearch.command(id, ana, { kind: 'continue' });
    await researchOnce(
      'w2',
      undefined,
      scripted(
        [{ content: 'Checking.', calls: [delegate] }, { content: '## Answer so far\nChecked.' }],
        [{ content: 'Nothing found about it.' }],
      ),
    );
    const steps = (await row(id)).steps;
    expect(steps.filter((s) => s.kind === 'round').map((s) => (s as unknown as { round: number }).round)).toEqual([
      1, 2,
    ]);
    expect(JSON.stringify(steps)).not.toContain('A plan that came to nothing.');
  });

  it('writes the report when asked, from the saved state, and the session is done', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nIt is discussed.' }],
        [{ content: withLeads }],
      ),
    );
    await dbResearch.command(id, ana, { kind: 'write_report' });
    const m = scripted([
      { content: '## Answer\nIt was discussed [n1].\n\n## What people are saying (unreviewed)\nA commenter [d1].' },
    ]);
    expect(await researchOnce('w2', undefined, m)).toBe(1);
    const r = await row(id);
    expect(r).toMatchObject({ status: 'done', partial: false });
    expect(r.report!.text).toContain('It was discussed'); // [n1] was never retrieved in this test: taken out
    expect((await commandRows(id)).every((c) => c.applied)).toBe(true);
  });

  it('a round that cannot be answered sends the session back to waiting with the reason, keeps its choices, and does not start again by itself', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nIt is discussed.' }],
        [{ content: withLeads }],
      ),
    );
    await dbResearch.command(id, ana, { kind: 'lead_choice', lead: 'L1', choice: 'follow' });
    await dbResearch.command(id, ana, { kind: 'continue' });
    const bad = () => new LlmError('the model gave nothing usable', 'answer');
    // three bad answers in a row, one for each time a worker takes it
    for (let i = 0; i < RESEARCH.maxAttempts; i++) await researchOnce(`w${i + 2}`, undefined, scripted([bad()]));
    const r = await sessionRow(id);
    expect(r).toMatchObject({ status: 'waiting', round: 1, error: expect.stringContaining('nothing usable') });
    const commands = await commandRows(id);
    expect(commands.find((c) => c.kind === 'continue')).toMatchObject({
      applied: true,
      error: expect.stringContaining('nothing usable'),
    });
    expect(commands.find((c) => c.kind === 'lead_choice')!.applied).toBe(false); // the choice is still there for the next try
    expect(await researchOnce('w9', undefined, scripted([]))).toBe(0);
    // the person starts the round again, and this time it works
    await dbResearch.command(id, ana, { kind: 'continue' });
    expect(
      await researchOnce(
        'w9',
        undefined,
        scripted([{ calls: [delegate] }, { content: '## Answer so far\nNothing.' }], [{ content: 'Found nothing.' }]),
      ),
    ).toBe(1);
    expect(await sessionRow(id)).toMatchObject({ status: 'waiting', round: 2, error: null });
  });

  it('checks a lead on its own: the worker runs one search, the findings are held, using them puts them in the session, and the next check can start', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nx' }],
        [{ content: withLeads }],
      ),
    );
    expect(await dbResearch.check(id, ana, 'L1')).toBe('ok');
    expect(await dbResearch.check(id, ana, 'L2')).toBe('busy'); // one undecided check at a time
    expect(await dbResearch.check(id, { ...ana, email: 'x@example.org', admin: false }, 'L2')).toBe('forbidden');
    expect(await researchOnce('w2', undefined, scripted([], [{ content: 'Our items confirm it [n1].' }]))).toBe(1);
    const got = (await dbResearch.get(id, ana))!.session!;
    expect(got.checks).toHaveLength(1);
    expect(got.checks[0]).toMatchObject({
      lead: 'L1',
      status: 'done',
      decision: null,
      findings: 'Our items confirm it [n1].',
    });
    expect((await sessionRow(id)).status).toBe('waiting'); // checking did not move the session
    expect(await dbResearch.decide(id, ana, got.checks[0]!.id, 'use')).toBe('ok');
    const after = (await sessionRow(id)).state as unknown as { messages: { content: string }[] };
    expect(JSON.stringify(after.messages.at(-1))).toContain('Our items confirm it [n1].');
    expect(await dbResearch.check(id, ana, 'L2')).toBe('ok'); // decided: the next one can start
    // starting the round leaves an undecided check behind
    await dbResearch.command(id, ana, { kind: 'write_report' });
    const [left] = await sql<
      { decision: string | null }[]
    >`SELECT decision FROM research_checks WHERE run_id = ${id} ORDER BY id DESC LIMIT 1`;
    expect(left!.decision).toBe('discard');
  });

  it('an agent sent to find something out (a check with a question and no lead): the worker runs it as written, the findings are held, and the session is untouched', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nx' }],
        [{ content: withLeads }],
      ),
    );
    const [made] = await sql<{ id: number }[]>`
      INSERT INTO research_checks (run_id, question, base_round, created_by)
      VALUES (${id}, 'Who funds METR?', 1, 'ana@example.org') RETURNING id::int`;
    const asked: string[] = [];
    const m = scripted([], [{ content: 'It is funded by donors [n1].\nWorth following: a donor with ties to a lab.' }]);
    const turn = m.turn!;
    m.turn = async (role, o) => (asked.push(o.messages.map((x) => String(x.content)).join('\n')), turn(role, o));
    expect(await researchOnce('w2', undefined, m)).toBe(1);
    expect(asked.join('\n')).toContain('Find out, in our items and on the web: Who funds METR?');
    const [c] = await sql<
      {
        status: string;
        findings: string | null;
        lead_id: string | null;
        decision: string | null;
        lease: string | null;
      }[]
    >`SELECT status, findings, lead_id, decision, lease_owner AS lease FROM research_checks WHERE id = ${made!.id}`;
    expect(c).toMatchObject({
      status: 'done',
      findings: 'It is funded by donors [n1].\nWorth following: a donor with ties to a lab.',
      lead_id: null,
      decision: null,
      lease: null,
    });
    expect((await sessionRow(id)).status).toBe('waiting'); // the session did not move
    expect(await researchOnce('w2', undefined, scripted([]))).toBe(0); // nothing left to do
  });

  it('an agent sent out whose session has gone on fails with the reason, without calling the model', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nx' }],
        [{ content: withLeads }],
      ),
    );
    const [made] = await sql<{ id: number }[]>`
      INSERT INTO research_checks (run_id, question, base_round, created_by) VALUES (${id}, 'Who funds METR?', 1, 'ana@example.org') RETURNING id::int`;
    await sql`UPDATE research_runs SET status = 'cancelled' WHERE id = ${id}`;
    expect(await researchOnce('w2', undefined, scripted([]))).toBe(1);
    const [c] = await sql<
      { status: string; error: string | null }[]
    >`SELECT status, error FROM research_checks WHERE id = ${made!.id}`;
    expect(c).toEqual({ status: 'failed', error: 'The session is no longer waiting.' });
  });

  // A session that waits, with a finished check that has a question, no lead, and two open points in its findings.
  const sentOut = async (findings: string) => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nx' }],
        [{ content: withLeads }],
      ),
    );
    expect(await dbResearch.check(id, ana, { question: 'Who funds METR?' })).toBe('ok');
    expect(await dbResearch.check(id, ana, 'L1')).toBe('busy'); // the same one-at-a-time rule
    await researchOnce('w2', undefined, scripted([], [{ content: findings }]));
    const got = (await dbResearch.get(id, ana))!.session!;
    return { id, check: got.checks[0]! };
  };
  const found =
    'It is funded by donors [n1].\nWorth following: a donor has ties to a lab [n1].\nWorth following: METR funders and their ties to labs.';
  const stateOf = async (id: number) =>
    (await sessionRow(id)).state as unknown as {
      leads: { id: string; text: string; keys: string[]; round: number }[];
      leadSeq: number;
      messages: { content: string }[];
    };

  it('an agent sent out is read back with its question and no lead; given to the main agent, it adds a note naming the question, and no leads', async () => {
    const { id, check } = await sentOut(found);
    expect(check).toMatchObject({
      lead: null,
      question: 'Who funds METR?',
      status: 'done',
      decision: null,
      usedAs: null,
    });
    expect(await dbResearch.decide(id, ana, check.id, 'use')).toBe('ok');
    const st = await stateOf(id);
    expect(st.messages.at(-1)!.content).toContain('an agent sent to find out: "Who funds METR?"');
    expect(st.messages.at(-1)!.content).toContain('It is funded by donors [n1].');
    expect(st.leads.map((l) => l.id)).toEqual(['L1', 'L2']); // none added
    expect((await dbResearch.get(id, ana))!.session!.checks[0]).toMatchObject({ decision: 'use', usedAs: 'agent' });
  });

  it('turned into leads, its open points become leads of the round (one already there is not added twice), its sources join, and the main agent gets no note', async () => {
    const { id, check } = await sentOut(found);
    const before = await stateOf(id);
    expect(await dbResearch.decide(id, ana, check.id, 'use', 'leads')).toBe('ok');
    const st = await stateOf(id);
    // "METR funders and their ties to labs." is lead L2 already: only the donor point is new
    expect(st.leads.slice(2)).toEqual([
      expect.objectContaining({ id: 'L3', text: 'a donor has ties to a lab.', keys: ['n1'], round: 1 }),
    ]);
    expect(st.leadSeq).toBeGreaterThanOrEqual(3);
    expect(st.messages).toHaveLength(before.messages.length); // no note
    expect((await dbResearch.get(id, ana))!.session!.checks[0]).toMatchObject({ usedAs: 'leads' });
  });

  it('both: the note and the leads', async () => {
    const { id, check } = await sentOut(found);
    const before = await stateOf(id);
    expect(await dbResearch.decide(id, ana, check.id, 'use', 'both')).toBe('ok');
    const st = await stateOf(id);
    expect(st.messages).toHaveLength(before.messages.length + 1);
    expect(st.leads.map((l) => l.id)).toEqual(['L1', 'L2', 'L3']);
  });

  it('turning into leads a check that has no open point says so, and leaves the check undecided so it can still be given to the main agent', async () => {
    const { id, check } = await sentOut('It is funded by donors [n1]. Nothing else to follow.');
    expect(await dbResearch.decide(id, ana, check.id, 'use', 'leads')).toBe('no_leads');
    expect((await dbResearch.get(id, ana))!.session!.checks[0]).toMatchObject({ decision: null });
    expect(await dbResearch.decide(id, ana, check.id, 'use', 'agent')).toBe('ok');
  });

  it('a lead check still works as before (it names the lead in the note)', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nx' }],
        [{ content: withLeads }],
      ),
    );
    expect(await dbResearch.check(id, ana, 'L1')).toBe('ok');
    await researchOnce('w2', undefined, scripted([], [{ content: 'Confirmed [n1].' }]));
    const c = (await dbResearch.get(id, ana))!.session!.checks[0]!;
    expect(c).toMatchObject({ lead: 'L1', question: null });
    await dbResearch.decide(id, ana, c.id, 'use');
    expect((await stateOf(id)).messages.at(-1)!.content).toContain(
      'one lead checked: "a commenter says the eval changed quietly.',
    );
  });

  it('a session nobody touches for a week is closed: the report is written from what it has', async () => {
    const id = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nIt is discussed.' }],
        [{ content: withLeads }],
      ),
    );
    await sql`UPDATE research_runs SET waiting_since = now() - make_interval(days => ${RESEARCH.sessionIdleDays + 1}) WHERE id = ${id}`;
    const m = scripted([{ content: '## Answer\nWhat we have [n1].' }]);
    expect(await researchOnce('w2', undefined, m)).toBe(1);
    expect(await row(id)).toMatchObject({ status: 'done' });
    expect((await commandRows(id)).map((c) => [c.kind, c.actor])).toEqual([['write_report', 'system']]);
    // a session waiting for less than that is left alone
    const other = await makeSession();
    await researchOnce(
      'w1',
      undefined,
      scripted(
        [{ calls: [delegate] }, { content: judged }, { content: '## Answer so far\nIt is discussed.' }],
        [{ content: withLeads }],
      ),
    );
    expect(await researchOnce('w3', undefined, scripted([]))).toBe(0);
    expect((await sessionRow(other)).status).toBe('waiting');
  });

  it('a run whose worker died after a round carries on from the saved state, with its trace, and does not start again', async () => {
    const id = await makeRun(0.25);
    // a first worker does round 1 of an automatic run, then dies: we play that by running a loop that stops after one round
    const m1 = scripted([{ calls: [delegate] }, new LlmError('provider down', 'provider')], [{ content: 'Found.' }]);
    await expect(researchOnce('w1', undefined, m1)).rejects.toThrow('provider down');
    const afterCrash = await sessionRow(id);
    expect(afterCrash.round).toBe(1); // the round was saved
    expect(afterCrash.state).not.toBeNull();
    await sql`UPDATE research_runs SET lease_expires_at = now() - interval '1 minute' WHERE id = ${id}`;
    const m2 = scripted([{ content: '## Answer\nIt was found [n1].' }]);
    expect(await researchOnce('w2', undefined, m2)).toBe(1);
    const r = await row(id);
    expect(r.status).toBe('done');
    expect(r.steps.filter((s) => s.kind === 'start')).toHaveLength(1); // the trace of the first worker was kept
    expect(r.steps.filter((s) => s.kind === 'delegate')).toHaveLength(1); // and the search was not done again
  });
});

// ── questions about a run: answered from what the run holds, by one model turn without tools ─────────────────────────────────────────────
describe('a question about a run, in the worker', () => {
  beforeEach(resetData);

  const finished = async () => {
    const evidence = {
      items: [
        {
          key: 'n1',
          kind: 'news_article',
          source: 'Reuters',
          title: 'Binance loses money',
          summary: 'It lost $6.3B.',
          url: null,
          discussionUrl: null,
          publishedAt: '2026-11-10T00:00:00.000Z',
          lang: 'en',
          similarity: 0.6,
          copies: 1,
          cited: true,
        },
      ],
      web: [],
      talk: [],
      removed: 0,
    };
    const [r] = await sql<{ id: number }[]>`
      INSERT INTO research_runs (question, days, status, mode, created_by, created_by_name, report)
      VALUES ('What happened to Binance?', 7, 'done', 'auto', 'ana@example.org', 'Ana Ruiz',
              ${JSON.stringify({ text: '## Answer\nIt lost $6.3B [n1].', ...evidence })}::jsonb) RETURNING id::int`;
    return r!.id;
  };
  const answering = (content: string | null | Error, seen: { role: string; content: string }[][] = []): Overrides => ({
    answerPrompt: 'ANSWER PROMPT',
    answerTurn: async (messages) => {
      seen.push(messages);
      if (content instanceof Error) throw content;
      return content;
    },
  });
  const row = async (id: number) =>
    (
      await sql<
        {
          status: string;
          answer: string | null;
          removed: number;
          error: string | null;
          cost: string;
          lease: string | null;
        }[]
      >`SELECT status, answer, removed::int, error, cost_usd::text AS cost, lease_owner AS lease FROM research_questions WHERE id = ${id}`
    )[0]!;

  it('answers a queued question from the report and the sources, takes out a citation of something never retrieved, and frees the lease', async () => {
    const id = await finished();
    await dbResearch.askQuestion(id, ana, 'How much did it lose?');
    const seen: { role: string; content: string }[][] = [];
    expect(await researchOnce('w1', undefined, answering('It lost $6.3B [n1], some say more [n9].', seen))).toBe(1);
    expect(await row(1)).toMatchObject({
      status: 'done',
      answer: 'It lost $6.3B [n1], some say more.',
      removed: 1,
      error: null,
      lease: null,
    });
    expect(seen[0]![0]).toEqual({ role: 'system', content: 'ANSWER PROMPT' });
    expect(seen[0]![1]!.content).toContain('THE REPORT:\n## Answer\nIt lost $6.3B [n1].');
    expect(seen[0]![1]!.content).toContain('[n1] news · Reuters · 2026-11-10');
    expect(seen[0]![1]!.content).toContain('THE QUESTION NOW: How much did it lose?');
    expect(await researchOnce('w1', undefined, answering('never used'))).toBe(0); // nothing left to do
  });

  it('carries the earlier answers into the next question', async () => {
    const id = await finished();
    await dbResearch.askQuestion(id, ana, 'How much did it lose?');
    await researchOnce('w1', undefined, answering('Six billion [n1].'));
    await dbResearch.askQuestion(id, ana, 'And who says so?');
    const seen: { role: string; content: string }[][] = [];
    await researchOnce('w1', undefined, answering('Reuters [n1].', seen));
    expect(seen[0]![1]!.content).toContain(
      'EARLIER QUESTIONS AND ANSWERS:\nQ: How much did it lose?\nA: Six billion [n1].',
    );
  });

  it('a question about a session that waits is answered from the report so far and the session’s evidence', async () => {
    const id = await makeSession();
    await sql`UPDATE research_runs SET status = 'waiting', round = 1,
      steps = ${JSON.stringify([{ at: '2026-11-10T00:00:00.000Z', spent: 0, kind: 'interim', round: 1, text: '## Answer so far\nIt is discussed.' }])}::jsonb,
      state = ${JSON.stringify({
        version: 1,
        round: 1,
        delegations: 1,
        leadSeq: 0,
        messages: [],
        leads: [],
        starred: [],
        starTold: [],
        evidence: {
          items: [
            {
              key: 'n1',
              kind: 'news_article',
              source: 'rss:test',
              title: 'A title',
              summary: 'S',
              url: null,
              discussionUrl: null,
              publishedAt: '2026-11-10T00:00:00.000Z',
              lang: 'en',
              similarity: 0.7,
              copies: 1,
            },
          ],
          web: [],
          talk: [],
        },
      })}::jsonb
      WHERE id = ${id}`;
    await dbResearch.askQuestion(id, ana, 'What do we have so far?');
    const seen: { role: string; content: string }[][] = [];
    await researchOnce('w1', undefined, answering('A little [n1].', seen));
    expect(seen[0]![1]!.content).toContain('THE REPORT:\n## Answer so far\nIt is discussed.');
    expect(seen[0]![1]!.content).toContain('[n1] news · rss:test');
    expect(await row(1)).toMatchObject({ status: 'done', answer: 'A little [n1].' });
    expect((await sessionRow(id)).status).toBe('waiting'); // the session is untouched
  });

  it('a bad answer fails the question with the reason; the provider failing gives it back to be tried again', async () => {
    const id = await finished();
    await dbResearch.askQuestion(id, ana, 'How much did it lose?');
    await researchOnce('w1', undefined, answering(new LlmError('the model gave no answer', 'answer')));
    expect(await row(1)).toMatchObject({ status: 'failed', error: 'the model gave no answer', lease: null });
    await sql`UPDATE research_questions SET status = 'done' WHERE id = 1`; // so the next one may be asked
    await dbResearch.askQuestion(id, ana, 'Try again please?');
    await expect(researchOnce('w1', undefined, answering(new LlmError('OpenRouter 503', 'provider')))).rejects.toThrow(
      'OpenRouter 503',
    );
    expect(await row(2)).toMatchObject({ status: 'queued', lease: null });
    await researchOnce('w1', undefined, answering('Now it works [n1].'));
    expect(await row(2)).toMatchObject({ status: 'done', answer: 'Now it works [n1].' });
  });

  it('a run that is no longer there to answer from fails the question without calling the model', async () => {
    const id = await finished();
    await dbResearch.askQuestion(id, ana, 'How much did it lose?');
    await sql`UPDATE research_runs SET status = 'cancelled', report = NULL WHERE id = ${id}`;
    await researchOnce('w1', undefined, answering(new Error('the model must not be called')));
    expect(await row(1)).toMatchObject({ status: 'failed' });
  });

  it('nothing is answered when the day’s budget is spent', async () => {
    const id = await finished();
    await dbResearch.askQuestion(id, ana, 'How much did it lose?');
    await sql`INSERT INTO llm_spend (stage, model, cost_usd, input_tokens, output_tokens) VALUES ('stage1', 'm', 5, 1, 1)`;
    expect(await researchOnce('w1', 5, answering('x'))).toBe(0);
    expect(await row(1)).toMatchObject({ status: 'queued' });
  });
});
