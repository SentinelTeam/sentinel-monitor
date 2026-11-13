// The research loop with a scripted model and fake tools: the rules (money, limits, cancelling, what a bad call is told) and the trace.
import { describe, expect, it } from 'vitest';
import { LlmError } from '../lib/llm-error';
import type { ChatMessage, ToolCall, ToolTurn } from '../lib/openrouter';
import { type LoopDeps, type Role, type TraceEvent, runResearch } from '../research/loop';
import { type Tool, defineTool } from '../research/tools';
import { z } from 'zod';

// ── a scripted model ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Each role has a queue of turns to give. A turn is words, tool calls, or both; every turn costs `cost` dollars.
type Step = { content?: string; calls?: { name: string; arguments: unknown; id?: string }[] };
const asTurn = (s: Step): ToolTurn => {
  const toolCalls: ToolCall[] = (s.calls ?? []).map((c, i) => ({
    id: c.id ?? `call${Math.random().toString(36).slice(2, 8)}${i}`,
    name: c.name,
    arguments: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments),
  }));
  return {
    content: s.content ?? null,
    toolCalls,
    message: { role: 'assistant', content: s.content ?? null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
  };
};

function setup(
  script: { orchestrator: Step[]; searcher?: Step[] },
  opts: { cost?: number; stop?: () => boolean } = {},
) {
  const queues = { orchestrator: [...script.orchestrator], searcher: [...(script.searcher ?? [])] };
  const seen: { role: Role; toolChoice?: string; messages: ChatMessage[] }[] = [];
  const events: TraceEvent[] = [];
  const spent: [number, string][] = [];
  const deps: LoopDeps = {
    prompts: { orchestrator: 'ORCH', searcher: 'SEARCH' },
    async turn(role, o) {
      seen.push({ role, toolChoice: o.toolChoice, messages: [...o.messages] });
      const step = queues[role].shift();
      if (!step) throw new Error(`the test scripted no more ${role} turns`);
      await o.onUsage?.({ costUsd: opts.cost ?? 0.01, inputTokens: 100, outputTokens: 10 });
      return asTurn(step);
    },
    makeTools(evidence, onUsage): Tool[] {
      return [
        defineTool({
          name: 'search_items',
          description: 'search',
          parameters: z.object({ query: z.string().min(3) }),
          example: '{"query":"x"}',
          async run({ query }) {
            await onUsage({ costUsd: 0.001, inputTokens: 5, outputTokens: 0 }, 'embedding');
            const key = `n${evidence.items.size + 1}`;
            evidence.items.set(key, {
              key,
              kind: 'news_article',
              source: 'rss:test',
              title: `About ${query}`,
              summary: 'A summary.',
              url: 'https://example.org',
              discussionUrl: null,
              publishedAt: '2026-11-10T00:00:00.000Z',
              lang: 'en',
              similarity: 0.7,
              copies: 1,
            });
            return `1 items for "${query}":\n\n[${key}] news · rss:test · 2026-11-10\nSUMMARY: A summary.`;
          },
        }),
      ];
    },
    onUsage: (u, what) => void spent.push([u.costUsd, what]),
    emit: (e) => void events.push(e),
    shouldStop: async () => opts.stop?.() ?? false,
    today: '2026-11-13',
  };
  return { deps, seen, events, spent, left: () => queues };
}

const input = { question: 'What happened with METR?', days: 7, capUsd: 0.25 };
const delegate = (q: string) => ({ name: 'delegate', arguments: { sub_question: q } });
const searchCall = (q: string) => ({ name: 'search_items', arguments: { query: q } });

describe('runResearch', () => {
  it('plans, delegates two searches that run at once, and writes a report whose citations were checked', async () => {
    const s = setup({
      orchestrator: [
        {
          content: 'Plan: who reported it; what numbers.',
          calls: [delegate('Who reported the METR result?'), delegate('What numbers were given?')],
        },
        { content: 'METR published a result [n1]. Another claim [n9] and a page [w1].' },
      ],
      searcher: [
        { calls: [searchCall('metr result')] },
        { calls: [searchCall('metr numbers')] },
        { content: 'Found one report [n1].' },
        { content: 'Found numbers [n2].' },
      ],
    });
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.partial).toBe(false);
    // [n9] and [w1] were never retrieved: taken out. [n1] was: kept.
    expect(out.report.text).toBe('METR published a result [n1]. Another claim and a page.');
    expect(out.report.removed).toBe(2);
    expect(out.report.items.map((i) => [i.key, i.cited])).toEqual([
      ['n1', true],
      ['n2', false],
    ]);
    const kinds = s.events.map((e) => e.kind);
    expect(kinds[0]).toBe('start');
    expect(kinds[1]).toBe('plan');
    expect(kinds.filter((k) => k === 'delegate')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'tool')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'findings')).toHaveLength(2);
    expect(kinds.at(-1)).toBe('report');
    // the findings of both searchers went back to the main model as tool results, in the order asked
    const lastOrch = s.seen.filter((x) => x.role === 'orchestrator').at(-1)!;
    expect(lastOrch.messages.filter((m) => m.role === 'tool').map((m) => (m as { content: string }).content)).toEqual([
      'Found one report [n1].',
      'Found numbers [n2].',
    ]);
    // money: 2 orchestrator turns + 4 searcher turns at 0.01, 2 searches at 0.001
    expect(out.spent).toBeCloseTo(0.062, 6);
    expect(s.spent.reduce((a, [c]) => a + c, 0)).toBeCloseTo(0.062, 6);
    expect(s.spent.filter(([, w]) => w === 'embedding')).toHaveLength(2);
  });

  it('stops searching when the spend reaches the cap minus the reserve, and writes the report from what it has, marked partial', async () => {
    // cap 0.10 -> reserve 0.025 -> searching stops at 0.075; every turn costs 0.04
    const s = setup(
      {
        orchestrator: [
          { calls: [delegate('First question to look into'), delegate('Second question to look into')] },
          { content: 'Report from what we have [n1].' },
        ],
        searcher: [
          { calls: [searchCall('first thing')] },
          { calls: [searchCall('second thing')] },
          { content: 'Findings one.' },
          { content: 'Findings two.' },
        ],
      },
      { cost: 0.04 },
    );
    const out = await runResearch({ ...input, capUsd: 0.1 }, s.deps);
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.partial).toBe(true);
    const orch = s.seen.filter((x) => x.role === 'orchestrator');
    expect(orch.at(-1)!.toolChoice).toBe('none'); // the report turn cannot ask for tools
    expect(s.events.some((e) => e.kind === 'budget')).toBe(true);
    const searcherTurns = s.seen.filter((x) => x.role === 'searcher');
    // each searcher was cut to a findings turn without tools once the money was gone
    expect(searcherTurns.some((x) => x.toolChoice === 'none')).toBe(true);
  });

  it('a delegation asked for after the budget is used up is not started, and the model is told', async () => {
    const s = setup(
      { orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'Nothing more to say.' }] },
      { cost: 0.2 },
    );
    const out = await runResearch({ ...input, capUsd: 0.25 }, s.deps);
    // the first model turn already cost 0.2 > cap - reserve (0.1875): the delegate is refused, then the report is forced
    expect(out.status === 'done' && out.partial).toBe(true);
    const told = s.seen
      .at(-1)!
      .messages.filter((m) => m.role === 'tool')
      .map((m) => (m as { content: string }).content);
    expect(told[0]).toContain('Not searched');
    expect(s.seen.filter((x) => x.role === 'searcher')).toHaveLength(0);
  });

  it('a cancelled run stops at the next step and says so', async () => {
    let calls = 0;
    const s = setup(
      {
        orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'never reached' }],
        searcher: [{ calls: [searchCall('x thing')] }, { content: 'f' }],
      },
      { stop: () => ++calls > 3 },
    );
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('cancelled');
    expect(s.events.some((e) => e.kind === 'report')).toBe(false);
  });

  it('a tool call with bad JSON, bad arguments or a tool that does not exist is answered with the error, and the searcher goes on', async () => {
    const s = setup({
      orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'Done [n1].' }],
      searcher: [
        {
          calls: [
            { name: 'search_items', arguments: 'oops not json' },
            { name: 'search_items', arguments: { query: 'x' } },
            { name: 'nope', arguments: {} },
          ],
        },
        { calls: [searchCall('proper query')] },
        { content: 'Found it [n1].' },
      ],
    });
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    const second = s.seen.filter((x) => x.role === 'searcher')[1]!;
    const answers = second.messages.filter((m) => m.role === 'tool').map((m) => (m as { content: string }).content);
    expect(answers[0]).toMatch(/not valid JSON/);
    expect(answers[1]).toMatch(/bad arguments for search_items/);
    expect(answers[2]).toMatch(/no tool called nope/);
  });

  it('a main model that answers without searching is asked once to search; if it still does not, the report is marked partial', async () => {
    const s = setup({ orchestrator: [{ content: 'I know this already.' }, { content: 'Still no searching.' }] });
    const out = await runResearch(input, s.deps);
    expect(out.status === 'done' && out.partial).toBe(true);
    expect(s.seen).toHaveLength(2);
    expect((s.seen[1]!.messages.at(-1) as { content: string }).content).toMatch(/not searched yet/);
  });

  it('more delegations in one turn than allowed: the extra ones are not started', async () => {
    const many = Array.from({ length: 7 }, (_, i) => delegate(`Question number ${i + 1} to look into`));
    const s = setup({
      orchestrator: [{ calls: many }, { content: 'Report.' }],
      searcher: Array.from({ length: 5 }, () => ({ content: 'findings' })),
    });
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    expect(s.events.filter((e) => e.kind === 'delegate')).toHaveLength(5);
    const told = s.seen
      .at(-1)!
      .messages.filter((m) => m.role === 'tool')
      .map((m) => (m as { content: string }).content);
    expect(told.slice(5).every((t) => t.includes('at most 5 delegations'))).toBe(true);
  });

  it('a searcher that keeps asking for tools is cut after its turn limit and made to write its findings', async () => {
    const s = setup({
      orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'Report.' }],
      searcher: [
        { calls: [searchCall('one thing')] },
        { calls: [searchCall('two thing')] },
        { calls: [searchCall('three thing')] },
        { calls: [searchCall('four thing')] },
        { content: 'What I found.' },
      ],
    });
    await runResearch(input, s.deps);
    const turns = s.seen.filter((x) => x.role === 'searcher');
    expect(turns).toHaveLength(5);
    expect(turns.slice(0, 4).every((t) => t.toolChoice === 'auto')).toBe(true);
    expect(turns[4]!.toolChoice).toBe('none');
  });

  it('a searcher has a limit of tool calls in all, not only of turns: the calls over it are answered with an error, then it must write', async () => {
    const three = [searchCall('one thing'), searchCall('two thing'), searchCall('three thing')];
    const s = setup({
      orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'Report.' }],
      searcher: [{ calls: three }, { calls: three }, { content: 'What I found.' }],
    });
    await runResearch(input, s.deps);
    expect(s.events.filter((e) => e.kind === 'tool')).toHaveLength(4); // 4 ran; 2 of the 6 asked for were refused
    const turns = s.seen.filter((x) => x.role === 'searcher');
    expect(turns).toHaveLength(3);
    expect(turns[2]!.toolChoice).toBe('none'); // at the limit the next turn is the findings
    const refused = turns[2]!.messages.filter(
      (m) => m.role === 'tool' && (m as { content: string }).content.startsWith('Error: no more tool calls'),
    );
    expect(refused).toHaveLength(2);
  });

  it('the main model is given the round limit: the last turn cannot ask for tools', async () => {
    const loop = Array.from({ length: 3 }, () => ({ calls: [delegate('Another thing to look into')] }));
    const s = setup({
      orchestrator: [...loop, { content: 'Final report.' }],
      searcher: [{ content: 'f1' }, { content: 'f2' }, { content: 'f3' }],
    });
    const out = await runResearch(input, s.deps);
    expect(out.status === 'done' && out.partial).toBe(true);
    expect(s.seen.filter((x) => x.role === 'orchestrator').at(-1)!.toolChoice).toBe('none');
  });

  it('a model turn that fails is thrown to the caller (the worker decides: retry or count a bad answer)', async () => {
    const s = setup({ orchestrator: [] });
    s.deps.turn = async () => {
      throw new LlmError('OpenRouter 503', 'provider');
    };
    await expect(runResearch(input, s.deps)).rejects.toThrow('OpenRouter 503');
  });

  it('a searcher whose model gives unusable answers fails that search, not the run; a provider failure still stops the run', async () => {
    const s = setup({
      orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'Report without it.' }],
      searcher: [],
    });
    const real = s.deps.turn;
    s.deps.turn = async (role, o) => {
      if (role === 'searcher') throw new LlmError('Answer for x did not match', 'answer');
      return real(role, o);
    };
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    const told = s.seen
      .at(-1)!
      .messages.filter((m) => m.role === 'tool')
      .map((m) => (m as { content: string }).content);
    expect(told[0]).toMatch(/this search failed/);

    const p = setup({ orchestrator: [{ calls: [delegate('Something to look up')] }] });
    p.deps.turn = async (role, o) => {
      if (role === 'searcher') throw new LlmError('OpenRouter 503', 'provider');
      return await setup({ orchestrator: [{ calls: [delegate('Something to look up')] }] }).deps.turn(role, o);
    };
    await expect(runResearch(input, p.deps)).rejects.toThrow('OpenRouter 503');
  });

  it('a final turn with no words is a bad answer', async () => {
    const s = setup({
      orchestrator: [{ calls: [delegate('Something to look up')] }, { content: '' }],
      searcher: [{ content: 'f' }],
    });
    await expect(runResearch(input, s.deps)).rejects.toMatchObject({ kind: 'answer' });
  });
});
