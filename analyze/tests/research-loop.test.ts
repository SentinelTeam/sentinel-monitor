// The research loop with a scripted model and fake tools: the rules (money, limits, cancelling, what a bad call is told) and the trace.
import { describe, expect, it } from 'vitest';
import { RESEARCH } from '../config';
import { LlmError } from '../lib/llm-error';
import type { ChatMessage, ToolCall, ToolTurn } from '../lib/openrouter';
import {
  type Choices,
  type LoopDeps,
  type Role,
  type SessionState,
  type TraceEvent,
  canStartRound,
  choicesMessage,
  fromFirstHeading,
  parseLeads,
  readingMessage,
  runResearch,
} from '../research/loop';
import { type Tool, defineTool, researchTools } from '../research/tools';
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
          async run({ query }, onDetail) {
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
            onDetail?.({
              kind: 'items',
              window: 7,
              terms: ['x'],
              embedMs: 1,
              vector: { ms: 2, candidates: 1, best: 0.7, worst: 0.7 },
              words: { ms: 3, candidates: 0 },
              merge: { bar: 0.4, kept: 1 },
              collapse: { before: 1, after: 1 },
              returned: 1,
              items: [{ key, similarity: 0.7, via: 'meaning', copies: 1 }],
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
    modelFor: (role) => (role === 'orchestrator' ? 'test-main' : 'test-search'),
  };
  return { deps, seen, events, spent, left: () => queues };
}

const input = { question: 'What happened with METR?', days: 7, capUsd: 0.25 };
const delegate = (q: string) => ({ name: 'delegate', arguments: { sub_question: q, why: 'a reason for this search' } });
const searchCall = (q: string) => ({ name: 'search_items', arguments: { query: q } });

describe("the analyst's document", () => {
  const doc = 'METR changed its tasks in March. Nobody noticed.';
  const texts = (messages: ChatMessage[]) => messages.map((m) => String((m as { content?: unknown }).content ?? ''));

  it('gives the main model the document once, as untrusted text to build the report on, and remembers which version', async () => {
    const saved: SessionState[] = [];
    const s = setup({
      orchestrator: [
        { content: 'Plan.', calls: [delegate('Did METR change its tasks in March?')] },
        { content: '## Answer\nNothing is established.' },
      ],
      searcher: [{ content: 'Nothing found.' }],
    });
    s.deps.save = (state) => void saved.push(state);
    await runResearch({ ...input, draft: { id: 7, text: doc } }, s.deps);
    const first = texts(s.seen.find((x) => x.role === 'orchestrator')!.messages);
    expect(first[2]).toContain("THE ANALYST'S DOCUMENT:\n" + doc);
    expect(first[2]).toContain('works on a document of their own');
    expect(first[2]).toContain('not a source');
    expect(saved.at(-1)!.draftTold).toBe(7);
    // The same version again is not repeated; an edit is given as an edit.
    const again = setup({ orchestrator: [{ content: '## Answer\nNothing.' }] });
    await runResearch(
      { ...input, draft: { id: 7, text: doc }, resume: { state: saved.at(-1)!, choices: null } },
      again.deps,
    );
    expect(texts(again.seen[0]!.messages).filter((t) => t.includes("THE ANALYST'S DOCUMENT:"))).toHaveLength(1);
    const edited = setup({ orchestrator: [{ content: '## Answer\nNothing.' }] });
    await runResearch(
      { ...input, draft: { id: 9, text: 'METR changed its tasks.' }, resume: { state: saved.at(-1)!, choices: null } },
      edited.deps,
    );
    const last = texts(edited.seen[0]!.messages).filter((t) => t.includes("THE ANALYST'S DOCUMENT:"));
    expect(last).toHaveLength(2);
    expect(last[1]).toContain('The analyst edited their document');
    expect(last[1]).toContain('METR changed its tasks.');
  });

  it('an empty document is no document', async () => {
    const s = setup({
      orchestrator: [{ content: 'Plan.', calls: [delegate('What happened with METR?')] }, { content: '## Answer\nX.' }],
      searcher: [{ content: 'Nothing.' }],
    });
    await runResearch({ ...input, draft: { id: 1, text: '  ' } }, s.deps);
    expect(texts(s.seen[0]!.messages).some((t) => t.includes("THE ANALYST'S DOCUMENT"))).toBe(false);
  });
});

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
    const kinds = s.events.map((e) => e.kind).filter((k) => k !== 'model'); // the model turns have their own test
    expect(kinds[0]).toBe('start');
    expect(kinds[1]).toBe('round');
    expect(kinds[2]).toBe('plan');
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

  it('tells the main model what each key in the findings is, once, before its next turn (which may be the report)', async () => {
    const s = setup({
      orchestrator: [
        { content: 'Plan.', calls: [delegate('Who reported the METR result?')] },
        { content: 'Plan again.', calls: [delegate('And the numbers?')] },
        { content: 'Report [n1].' },
      ],
      searcher: [
        { calls: [searchCall('metr result')] },
        { content: 'Found one report [n1]. A commenter said so [n7].' },
        { calls: [searchCall('metr numbers')] },
        { content: 'Found numbers [n1][n2].' },
      ],
    });
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    const turns = s.seen.filter((x) => x.role === 'orchestrator');
    const lists = (i: number) =>
      turns[i]!.messages.filter((m) => m.role === 'user' && String(m.content).startsWith('WHAT THE KEYS')).map((m) =>
        String(m.content),
      );
    expect(lists(0)).toHaveLength(0); // nothing found yet
    expect(lists(1)).toHaveLength(1);
    expect(lists(1)[0]).toContain('[n1] news · rss:test · 2026-11-10 · About metr result');
    expect(lists(1)[0]).toContain('[n7] NOT RETRIEVED in this run');
    // the second round names n1 again: it is not listed twice, only n2 is new
    expect(lists(2)).toHaveLength(2);
    expect(lists(2)[1]).toContain('[n2] news');
    expect(lists(2)[1]).not.toContain('[n1]');
    // and the list came after the findings, so the turn that writes the report has it
    const last = turns.at(-1)!.messages;
    expect(String(last.at(-1)?.content)).toContain('[n2] news');
    expect(last.at(-2)?.role).toBe('tool');
  });

  it('puts every model turn in the trace: who, which search, which model, how long, the tokens, the cost and the tools it asked for', async () => {
    const s = setup({
      orchestrator: [
        { content: 'Plan.', calls: [delegate('Who reported the METR result?')] },
        { content: 'Report [n1].' },
      ],
      searcher: [{ calls: [searchCall('metr result')] }, { content: 'Found it [n1].' }],
    });
    await runResearch(input, s.deps);
    const models = s.events.filter((e) => e.kind === 'model');
    expect(models.map((m) => [m.role, m.delegate, m.model, m.toolCalls])).toEqual([
      ['orchestrator', undefined, 'test-main', 1], // the plan and one delegation
      ['searcher', 1, 'test-search', 1], // one search_items call
      ['searcher', 1, 'test-search', 0], // its findings
      ['orchestrator', undefined, 'test-main', 0], // the report
    ]);
    for (const m of models) expect(m).toMatchObject({ inputTokens: 100, outputTokens: 10, costUsd: 0.01 });
    expect(models.every((m) => typeof m.ms === 'number')).toBe(true);
    // the model turn is in the trace before what came of it, and the money so far includes it
    const kinds = s.events.map((e) => e.kind);
    expect(kinds.indexOf('model')).toBeLessThan(kinds.indexOf('plan'));
    expect(models[0]!.spent).toBeCloseTo(0.01, 6);
  });

  it('a tool call in the trace carries how long it took and what happened inside it, when the tool says', async () => {
    const s = setup({
      orchestrator: [{ calls: [delegate('Who reported the METR result?')] }, { content: 'Report.' }],
      searcher: [{ calls: [searchCall('metr result'), { name: 'nope', arguments: {} }] }, { content: 'f' }],
    });
    await runResearch(input, s.deps);
    const tools = s.events.filter((e) => e.kind === 'tool');
    const real = tools.find((t) => t.name === 'search_items')!;
    expect(real.ms).toBeGreaterThanOrEqual(0);
    expect(real.detail).toMatchObject({
      kind: 'items',
      vector: { candidates: 1 },
      merge: { kept: 1 },
      items: [{ via: 'meaning' }],
    });
    // a call to a tool that does not exist has a time and no detail
    const missing = tools.find((t) => t.name === 'nope')!;
    expect(missing.detail).toBeUndefined();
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

  it('with no money limit a run never stops for money, however much it has spent: only the rounds limit it', async () => {
    const s = setup(
      {
        orchestrator: [
          { calls: [delegate('Something to look up')] },
          { calls: [delegate('Something more')] },
          { content: 'Report.' },
        ],
        searcher: [{ calls: [searchCall('first thing')] }, { content: 'Findings one.' }, { content: 'Findings two.' }],
      },
      { cost: 50 }, // every model turn "costs" 50 dollars: with any cap the run would have stopped at once
    );
    const out = await runResearch({ ...input, capUsd: null }, s.deps);
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.partial).toBe(false);
    expect(s.events.some((e) => e.kind === 'budget')).toBe(false);
    expect(out.spent).toBeGreaterThan(100);
    expect(s.events.find((e) => e.kind === 'start')).toMatchObject({ capUsd: null });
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
    const max = RESEARCH.maxDelegates;
    const many = Array.from({ length: max + 2 }, (_, i) => delegate(`Question number ${i + 1} to look into`));
    const s = setup({
      orchestrator: [{ calls: many }, { content: 'Report.' }],
      searcher: Array.from({ length: max }, () => ({ content: 'findings' })),
    });
    const out = await runResearch({ ...input, capUsd: null }, s.deps);
    expect(out.status).toBe('done');
    expect(s.events.filter((e) => e.kind === 'delegate')).toHaveLength(max);
    const told = s.seen
      .at(-1)!
      .messages.filter((m) => m.role === 'tool')
      .map((m) => (m as { content: string }).content);
    expect(told.slice(max)).toHaveLength(2);
    expect(told.slice(max).every((t) => t.includes(`at most ${max} delegations`))).toBe(true);
  });

  it('a searcher that keeps asking for tools is cut after its turn limit and made to write its findings', async () => {
    const s = setup({
      orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'Report.' }],
      searcher: [
        ...Array.from({ length: RESEARCH.searcherTurns }, (_, i) => ({ calls: [searchCall(`thing number ${i + 1}`)] })),
        { content: 'What I found.' },
      ],
    });
    await runResearch({ ...input, capUsd: null }, s.deps);
    const turns = s.seen.filter((x) => x.role === 'searcher');
    expect(turns).toHaveLength(RESEARCH.searcherTurns + 1);
    expect(turns.slice(0, RESEARCH.searcherTurns).every((t) => t.toolChoice === 'auto')).toBe(true);
    expect(turns.at(-1)!.toolChoice).toBe('none');
  });

  it('a searcher has a limit of tool calls in all, not only of turns: the calls over it are answered with an error, then it must write', async () => {
    // Two turns that together ask for one call more than the limit.
    const calls = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => searchCall(`thing number ${from + i}`));
    const half = Math.ceil((RESEARCH.searcherToolCalls + 1) / 2);
    const asked = half * 2;
    const s = setup({
      orchestrator: [{ calls: [delegate('Something to look up')] }, { content: 'Report.' }],
      searcher: [{ calls: calls(half, 1) }, { calls: calls(half, half + 1) }, { content: 'What I found.' }],
    });
    await runResearch({ ...input, capUsd: null }, s.deps);
    expect(s.events.filter((e) => e.kind === 'tool')).toHaveLength(RESEARCH.searcherToolCalls); // the limit ran; the rest of those asked for were refused
    const turns = s.seen.filter((x) => x.role === 'searcher');
    expect(turns).toHaveLength(3);
    expect(turns[2]!.toolChoice).toBe('none'); // at the limit the next turn is the findings
    const refused = turns[2]!.messages.filter(
      (m) => m.role === 'tool' && (m as { content: string }).content.startsWith('Error: no more tool calls'),
    );
    expect(refused).toHaveLength(asked - RESEARCH.searcherToolCalls);
  });

  it('the main model is given the round limit: the last turn cannot ask for tools', async () => {
    const rounds = RESEARCH.maxRounds - 1; // the last round is the report
    const loop = Array.from({ length: rounds }, () => ({ calls: [delegate('Another thing to look into')] }));
    const s = setup({
      orchestrator: [...loop, { content: 'Final report.' }],
      searcher: Array.from({ length: rounds }, (_, i) => ({ content: `f${i + 1}` })),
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

  it('a searcher reads discussions and opens a thread, its lead is followed in a second round, and a discussion is cited only in its own section', async () => {
    const post = {
      id: 'reddit_post:1',
      thread: { type: 'reddit' as const, postId: 1 },
      kind: 'reddit_post' as const,
      source: 'r/singularity',
      author: 'poster',
      title: 'METR numbers',
      text: 'the post',
      url: 'https://reddit.com/r/singularity/1',
      publishedAt: '2026-11-10T00:00:00.000Z',
      score: null,
    };
    const s = setup({
      orchestrator: [
        { content: 'Plan: what people say.', calls: [delegate('What do people say about the METR result?')] },
        {
          content: 'Follow the lead.',
          calls: [delegate('Check the claim that the eval changed quietly, in our items and on the web')],
        },
        {
          content:
            '## Answer\nMETR published it [n1] and people reacted [d1].\n\n## What people are saying (unreviewed)\nA commenter says the eval changed [d2].',
        },
      ],
      searcher: [
        { calls: [{ name: 'search_discussions', arguments: { query: 'metr result', scope: 'ai' } }] },
        { calls: [{ name: 'read_thread', arguments: { key: 'd1' } }] },
        { content: '- People discuss it [d1].\nWorth following: a commenter says the eval changed quietly [d2].' },
        { calls: [searchCall('eval changed quietly')] },
        { content: 'Our items say nothing about it. Not found: the claim.' },
      ],
    });
    s.deps.makeTools = (evidence, onUsage) => [
      ...researchTools({
        evidence,
        days: 7,
        onUsage,
        findTalk: async () => [post],
        thread: async () => ({
          head: post,
          entries: [
            {
              ...post,
              id: 'reddit_comment:5',
              kind: 'reddit_comment',
              title: null,
              text: 'the eval changed quietly',
              score: 40,
            },
          ],
          note: null,
        }),
        find: async (_q, _d, _n, _u, onDetail) => {
          onDetail?.({
            terms: [],
            embedMs: 1,
            vector: { ms: 1, candidates: 0, best: null, worst: null },
            words: { ms: 1, candidates: 0 },
            merge: { bar: 0.4, kept: 0 },
            collapse: { before: 0, after: 0 },
            returned: 0,
            items: [],
          });
          return [];
        },
      }),
    ];
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    // the lead went to a second search
    expect(s.events.filter((e) => e.kind === 'delegate')).toHaveLength(2);
    // the trace names the tools, the keys they returned, and the thread that was opened
    const tools = s.events.filter((e) => e.kind === 'tool');
    expect(tools.map((e) => e.kind === 'tool' && [e.name, e.query, e.found])).toEqual([
      ['search_discussions', 'metr result', ['d1']],
      ['read_thread', '[d1]', ['d1', 'd2']],
      ['search_items', 'eval changed quietly', []],
    ]);
    // [n1] was never retrieved; [d1] stood in the answer, not in the section for people: both taken out; [d2] is in the section
    expect(out.report.text).toContain('METR published it and people reacted.');
    expect(out.report.text).toContain('A commenter says the eval changed [d2].');
    expect(out.report.removed).toBe(1);
    expect(out.report.misplaced).toBe(1);
    expect(out.report.talk.map((t) => [t.key, t.cited])).toEqual([
      ['d1', false],
      ['d2', true],
    ]);
    // the second searcher was handed the lead as its own sub-question, and the first one's findings (with the lead) went back to the main model
    expect(
      s.seen
        .filter((x) => x.role === 'orchestrator')[1]!
        .messages.some((m) => m.role === 'tool' && /Worth following/.test((m as { content: string }).content)),
    ).toBe(true);
  });
});

describe('leads', () => {
  it('are read from the "Worth following:" lines of a searcher’s findings, with the keys they name', () => {
    const found = parseLeads(
      '- People welcome the result [d1].\nWorth following: a commenter says the task selection changed between the reports [d2].\n- Worth following: METR’s funders [n3][d4]\nNot found: the figures.',
    );
    expect(found).toEqual([
      { text: 'a commenter says the task selection changed between the reports.', keys: ['d2'] },
      { text: 'METR’s funders', keys: ['n3', 'd4'] },
    ]);
    // A key written in place of a name stays a word, so the sentence still reads.
    expect(
      parseLeads('Worth following: The claim in [w17] that "the canal again trimmed limits" is outdated.'),
    ).toEqual([{ text: 'The claim in the source that "the canal again trimmed limits" is outdated.', keys: ['w17'] }]);
    expect(parseLeads('Worth following: [w2] says the limit is 32, as reported in [w3][w4].')).toEqual([
      { text: 'The source says the limit is 32, as reported in the sources.', keys: ['w2', 'w3', 'w4'] },
    ]);
    expect(parseLeads('Nothing to follow here.')).toEqual([]);
    expect(parseLeads('Worth following: x')).toEqual([]); // too short to be a lead
    expect(parseLeads('**Worth following:** None from these results that could change the answer.')).toEqual([]); // a line that says there is none
  });

  it('tell the main model what the person chose, and what it had suggested for the ones left to it', () => {
    const leads = [
      {
        id: 'L1',
        round: 1,
        delegate: 1,
        text: 'The eval changed',
        keys: ['d2'],
        suggestion: 'follow' as const,
        why: '',
      },
      { id: 'L2', round: 1, delegate: 1, text: 'Funders', keys: [], suggestion: 'skip' as const, why: '' },
      { id: 'L3', round: 1, delegate: 2, text: 'IPO filing', keys: ['n31'], suggestion: 'follow' as const, why: '' },
      { id: 'L4', round: 1, delegate: 2, text: 'A rumour', keys: [], suggestion: 'follow' as const, why: '' },
    ];
    const text = choicesMessage(leads, { action: 'continue', follow: ['L1'], drop: ['L4'], agent: ['L2', 'L3'] });
    expect(text).toContain('FOLLOW these');
    expect(text).toContain('- L1: The eval changed [d2]');
    expect(text).toContain('you had suggested following them');
    expect(text).toContain('- L3: IPO filing [n31]');
    expect(text).toContain('you had suggested skipping them, so skip them:\n- L2: Funders');
    expect(text).toContain('DROPPED these');
    expect(text).toContain('- L4: A rumour');
    expect(text).toContain('Leave them out of the report too'); // dropped is also out of the report, not only out of the searches
    expect(text.split('\n\n')[1]).not.toContain('L2'); // L2 is not in the followed list
  });

  it('tells the main model why a lead the analyst added matters, and how to check it', () => {
    const lead = {
      id: 'L5',
      round: 1,
      delegate: 0,
      text: 'A planned review was cancelled',
      keys: [],
      suggestion: 'follow' as const,
      why: '',
      matters: 'It would show the lab skipped a check',
      howToCheck: 'Look for the lab announcement',
      manual: true,
    };
    const text = choicesMessage([lead], { action: 'continue', follow: ['L5'], drop: [], agent: [] });
    expect(text).toContain('- L5: A planned review was cancelled (to check: Look for the lab announcement)');
    expect(text).toContain('(why it matters: It would show the lab skipped a check)');
  });

  it('the final report starts at its first heading: a line the model wrote before it is dropped', () => {
    expect(fromFirstHeading('I will check it once.\n\n## Answer\nIt happened [n1].')).toBe(
      '## Answer\nIt happened [n1].',
    );
    expect(fromFirstHeading('## Answer\nIt happened.')).toBe('## Answer\nIt happened.');
    expect(fromFirstHeading('No heading at all.')).toBe('No heading at all.');
  });

  it('a round is possible while rounds and money are left, and not after the last one', () => {
    expect(canStartRound(1, 0.05, 0.25)).toBe(true);
    expect(canStartRound(RESEARCH.maxRounds - 1, 0.05, 0.25)).toBe(false); // the next one would be the report
    expect(canStartRound(1, 0.24, 0.25)).toBe(false); // the reserve for the report is all that is left
    expect(canStartRound(1, 500, null)).toBe(true); // no cap: only the rounds count
    expect(canStartRound(RESEARCH.maxRounds - 1, 0, null)).toBe(false);
  });
});

describe('a supervised run', () => {
  const findings1 =
    '- People discuss it [d1].\nWorth following: a commenter says the eval changed quietly [d2].\nWorth following: METR funders and their ties to labs.';
  const suggestions = JSON.stringify([
    { id: 'L1', matters: 'If true, the eval result would be doubtful.', check: 'Look for METR’s changelog.' },
    { id: 'L2', matters: 'It would show who funds METR.', check: 'Look for its funders page.' },
  ]);

  // Round 1: the main model plans and delegates one search, the searcher answers with leads, the main model suggests what to do about them.
  async function roundOne(saved: SessionState[] = []) {
    const s = setup({
      orchestrator: [
        { content: 'Plan.', calls: [delegate('What do people say about the METR result?')] },
        { content: suggestions },
        { content: '## Answer so far\nPeople discuss it.' },
      ],
      searcher: [{ content: findings1 }],
    });
    s.deps.save = (state) => void saved.push(state);
    const out = await runResearch({ ...input, mode: 'supervised' }, s.deps);
    return { s, out, saved };
  }

  it('stops after the round, saves where it is, and says why each lead matters and how to check it', async () => {
    const { s, out, saved } = await roundOne();
    expect(out.status).toBe('waiting');
    if (out.status !== 'waiting') return;
    expect(out.state).toMatchObject({ version: 1, round: 1, delegations: 1, leadSeq: 2 });
    expect(out.state.leads).toEqual([
      {
        id: 'L1',
        round: 1,
        delegate: 1,
        text: 'a commenter says the eval changed quietly.',
        keys: ['d2'],
        suggestion: 'follow',
        why: '',
        matters: 'If true, the eval result would be doubtful.',
        howToCheck: 'Look for METR’s changelog.',
      },
      {
        id: 'L2',
        round: 1,
        delegate: 1,
        text: 'METR funders and their ties to labs.',
        keys: [],
        suggestion: 'follow',
        why: '',
        matters: 'It would show who funds METR.',
        howToCheck: 'Look for its funders page.',
      },
    ]);
    expect(saved).toHaveLength(1); // saved at the end of the round, once
    expect(saved[0]).toEqual(out.state);
    // the conversation was kept: the system prompt, the question, the plan, the findings, and what the keys in them are
    expect(out.state.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user']);
    expect(out.state.messages.at(-1)?.content).toMatch(/^WHAT THE KEYS IN THESE FINDINGS ARE/);
    expect(s.events.map((e) => e.kind).filter((k) => k === 'round' || k === 'interim' || k === 'leads')).toEqual([
      'round',
      'interim',
      'leads',
    ]); // the report so far comes before the leads
    expect(s.events.find((e) => e.kind === 'interim')).toMatchObject({
      round: 1,
      text: '## Answer so far\nPeople discuss it.',
    });
    expect(s.events.some((e) => e.kind === 'report')).toBe(false);
    expect(s.left().orchestrator).toHaveLength(0); // no turn was left over: it did not go on to a second round by itself
  });

  it('a lead that cannot be judged (the answer is not the JSON asked for) is suggested to be followed, and nothing fails', async () => {
    const s = setup({
      orchestrator: [
        { calls: [delegate('What do people say about the METR result?')] },
        { content: 'I think L1 matters.' },
        { content: '## Answer so far\nPeople discuss it.' },
      ],
      searcher: [{ content: findings1 }],
    });
    const out = await runResearch({ ...input, mode: 'supervised' }, s.deps);
    if (out.status !== 'waiting') throw new Error('it should wait');
    expect(out.state.leads.map((l) => l.suggestion)).toEqual(['follow', 'follow']);
  });

  it('a round that raised no lead waits without asking the main model for any suggestion', async () => {
    const s = setup({
      orchestrator: [
        { calls: [delegate('What do people say about the METR result?')] },
        { content: '## Answer so far\nPeople discuss it.' },
      ],
      searcher: [{ content: '- Nothing special [n1].' }],
    });
    const out = await runResearch({ ...input, mode: 'supervised' }, s.deps);
    expect(out.status).toBe('waiting');
    if (out.status === 'waiting') expect(out.state.leads).toEqual([]);
  });

  it('tells the main model once about the sources the analyst starred, and carries the stars on', async () => {
    const { out } = await roundOne();
    if (out.status !== 'waiting') throw new Error('it should wait');
    const key = 'n77';
    const found = {
      key,
      kind: 'news_article',
      source: 'rss:wired',
      title: 'A starred report',
      summary: 'It says something.',
      url: null,
      discussionUrl: null,
      publishedAt: '2026-11-10T00:00:00.000Z',
      lang: 'en',
      similarity: 0.8,
      copies: 1,
    };
    const starred = { ...out.state, evidence: { ...out.state.evidence, items: [found] }, starred: [key] };
    const choices: Choices = { action: 'continue', follow: [], drop: [], agent: [] };
    const turn = [
      { content: 'Checking.', calls: [delegate('Check something specific, in our items and the web')] },
      { content: '## Answer so far\nx' },
    ];
    const s2 = setup({ orchestrator: turn, searcher: [{ content: 'Nothing. Not found: it.' }] });
    const out2 = await runResearch({ ...input, mode: 'supervised', resume: { state: starred, choices } }, s2.deps);
    const told = s2.seen.find((x) => x.role === 'orchestrator')!.messages.at(-1) as { content: string };
    expect(told.content).toContain('STARRED these sources as important');
    expect(told.content).toContain(`[${key}]`);
    if (out2.status !== 'waiting') throw new Error('it should wait');
    expect(out2.state.starred).toEqual([key]);
    expect(out2.state.starTold).toEqual([key]);
    // the next round does not say it again
    const s3 = setup({ orchestrator: turn, searcher: [{ content: 'Nothing. Not found: it.' }] });
    await runResearch({ ...input, mode: 'supervised', resume: { state: out2.state, choices } }, s3.deps);
    const again = s3.seen.find((x) => x.role === 'orchestrator')!.messages.at(-1) as { content: string };
    expect(again.content).not.toContain('STARRED');
  });

  it('carries on from the saved state with the person’s choices: the main model is told them, and the next round is round 2', async () => {
    const { out } = await roundOne();
    if (out.status !== 'waiting') throw new Error('it should wait');
    const choices: Choices = { action: 'continue', follow: ['L1'], drop: ['L2'], agent: [] };
    const s2 = setup({
      orchestrator: [
        {
          content: 'Checking it.',
          calls: [delegate('Check that the eval changed quietly, in our items and on the web')],
        },
        { content: '## Answer so far\nPeople discuss it.' },
      ],
      searcher: [{ content: 'Our items say nothing about it. Not found: the claim.' }],
    });
    const out2 = await runResearch(
      { ...input, mode: 'supervised', resume: { state: { ...out.state, usedAnswers: [3] }, choices } },
      s2.deps,
    );
    expect(out2.status).toBe('waiting');
    if (out2.status !== 'waiting') return;
    expect(out2.state).toMatchObject({ round: 2, delegations: 2 });
    expect(out2.state.usedAnswers).toEqual([3]); // which answers the main model was given is kept from round to round
    // the evidence and the leads of round 1 are still there
    expect(out2.state.leads.map((l) => l.id)).toEqual(['L1', 'L2']);
    const told = s2.seen.find((x) => x.role === 'orchestrator')!.messages.at(-1) as { role: string; content: string };
    expect(told.role).toBe('user');
    expect(told.content).toContain('FOLLOW these');
    expect(told.content).toContain('L1: a commenter says the eval changed quietly');
    expect(told.content).toContain('DROPPED these');
    expect(s2.events.filter((e) => e.kind === 'start')).toHaveLength(0); // it is the same run: no second start
    expect(s2.events.find((e) => e.kind === 'round')).toMatchObject({ round: 2 });
  });

  it('writes the report when the person asks for it, from what it has: not marked partial, and the main model cannot call tools', async () => {
    const { out } = await roundOne();
    if (out.status !== 'waiting') throw new Error('it should wait');
    const s2 = setup({
      orchestrator: [
        { content: '## Answer\nPeople discuss it [d1].\n\n## What people are saying (unreviewed)\nA commenter [d2].' },
      ],
    });
    const out2 = await runResearch(
      {
        ...input,
        mode: 'supervised',
        resume: { state: out.state, choices: { action: 'report', follow: [], drop: [], agent: ['L1', 'L2'] } },
      },
      s2.deps,
    );
    expect(out2.status).toBe('done');
    if (out2.status !== 'done') return;
    expect(out2.partial).toBe(false);
    const turn = s2.seen.find((x) => x.role === 'orchestrator')!;
    expect(turn.toolChoice).toBe('none');
    expect((turn.messages.at(-1) as { content: string }).content).toContain('The analyst asks for the report now');
    expect((turn.messages.at(-1) as { content: string }).content).toContain('A lead the analyst dropped');
    expect(s2.events.some((e) => e.kind === 'budget' && /analyst asked/.test(e.message))).toBe(true);
  });

  it('checks one lead from the saved state: one search, nothing saved, the findings come back', async () => {
    const { out } = await roundOne();
    if (out.status !== 'waiting') throw new Error('it should wait');
    const s2 = setup({
      orchestrator: [],
      searcher: [{ content: 'Our items say nothing about it. Not found: the claim.' }],
    });
    const saved: SessionState[] = [];
    s2.deps.save = (state) => void saved.push(state);
    const out2 = await runResearch(
      { ...input, mode: 'supervised', resume: { state: out.state, choices: null }, check: { question: 'Check L1' } },
      s2.deps,
    );
    expect(out2).toMatchObject({ status: 'checked', findings: expect.stringContaining('Our items say nothing') });
    expect(saved).toHaveLength(0); // the session's state is not touched
    expect(s2.events.map((e) => e.kind).filter((k) => k !== 'model')).toEqual(['delegate', 'findings']);
    expect(s2.left().orchestrator).toHaveLength(0); // the main model was not asked anything
  });

  it('an automatic run saves after each round but does not stop, and raises no leads', async () => {
    const saved: SessionState[] = [];
    const s = setup({
      orchestrator: [{ calls: [delegate('What do people say about the METR result?')] }, { content: 'Report.' }],
      searcher: [{ content: findings1 }],
    });
    s.deps.save = (state) => void saved.push(state);
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    expect(saved).toHaveLength(1);
    expect(saved[0]!.leads).toEqual([]);
    expect(s.events.some((e) => e.kind === 'leads')).toBe(false);
  });
});

describe('reading the question before the first search', () => {
  const read = JSON.stringify({
    reading: 'The question is read as the METR report of November.',
    questions: ['The November report, or the one of March?', '', 'a third', 'a fourth'],
  });
  const withReading = (script: Parameters<typeof setup>[0]) => {
    const s = setup(script);
    s.deps.prompts = { ...s.deps.prompts, reading: 'READ' };
    return s;
  };

  it('a supervised run says how it reads the question, after a first look at our items, and waits before any search', async () => {
    const s = withReading({ orchestrator: [{ content: read }] });
    const saved: SessionState[] = [];
    s.deps.save = (state) => void saved.push(state);
    const out = await runResearch({ ...input, mode: 'supervised' }, s.deps);
    expect(out.status).toBe('waiting');
    if (out.status !== 'waiting') return;
    expect(out.state).toMatchObject({ round: 0, delegations: 0, leads: [] });
    expect(out.state.reading).toEqual({
      text: 'The question is read as the METR report of November.',
      questions: ['The November report, or the one of March?', 'a third'].slice(0, RESEARCH.readingQuestions),
    });
    expect(saved).toEqual([out.state]);
    // The reading turn has its own prompt and sees the first look; the main conversation holds only the question.
    expect(s.seen).toHaveLength(1);
    expect(s.seen[0]!.messages[0]!.content).toBe('READ');
    expect(s.seen[0]!.messages[1]!.content).toContain(
      'A FIRST LOOK AT WHAT WE COLLECTED:\n1 items for "What happened with METR?"',
    );
    expect(s.seen[0]!.toolChoice).toBe('none');
    expect(out.state.messages).toHaveLength(2);
    expect(s.events.map((e) => e.kind)).toEqual(['start', 'model', 'reading']);
    expect(s.events.find((e) => e.kind === 'delegate')).toBeUndefined();
  });

  it('carries on from the reading with what the person replied, and not with a message about leads', async () => {
    const first = withReading({ orchestrator: [{ content: read }] });
    const out = await runResearch({ ...input, mode: 'supervised' }, first.deps);
    if (out.status !== 'waiting') throw new Error('expected a waiting session');
    const s = withReading({
      orchestrator: [
        { content: 'Plan.', calls: [delegate('What does the November report say?')] },
        { content: '[]' },
        { content: '## Answer so far\nIt says little.' },
      ],
      searcher: [{ content: '- It says little [n1].' }],
    });
    const choices = { action: 'continue' as const, follow: [], drop: [], agent: [], reply: 'The November one.' };
    const out2 = await runResearch({ ...input, mode: 'supervised', resume: { state: out.state, choices } }, s.deps);
    expect(out2.status).toBe('waiting');
    if (out2.status !== 'waiting') return;
    const told = s.seen[0]!.messages.at(-1)!.content as string;
    expect(told).toContain('The question is read as the METR report of November.');
    expect(told).toContain('The analyst read this and replied: "The November one."');
    expect(s.seen[0]!.messages.some((m) => String(m.content).includes('has reviewed the leads'))).toBe(false);
    expect(out2.state).toMatchObject({ round: 1, reading: { told: true } });
    // The question is not read a second time.
    expect(s.events.some((e) => e.kind === 'reading')).toBe(false);
  });

  it('an automatic run states its reading to the main model and goes on without waiting', async () => {
    const s = withReading({
      orchestrator: [
        { content: read },
        { content: 'Plan.', calls: [delegate('What does the report say?')] },
        { content: '## Answer\nIt says little [n1].' },
      ],
      searcher: [{ content: '- It says little [n1].' }],
    });
    const out = await runResearch(input, s.deps);
    expect(out.status).toBe('done');
    const planTurn = s.seen[1]!;
    expect(planTurn.messages.at(-1)!.content).toContain(
      'Nobody was asked. Keep to this reading, and let the first sentence',
    );
  });

  it('goes on without a reading when the model does not give one', async () => {
    const s = withReading({
      orchestrator: [
        { content: 'I think it is about METR.' },
        { content: 'Plan.', calls: [delegate('What does the report say?')] },
        { content: '[]' },
        { content: '## Answer so far\nx' },
      ],
      searcher: [{ content: '- It says little [n1].' }],
    });
    const out = await runResearch({ ...input, mode: 'supervised' }, s.deps);
    expect(out.status).toBe('waiting');
    if (out.status !== 'waiting') return;
    expect(out.state.round).toBe(1);
    expect(out.state.reading).toBeUndefined();
    expect(s.events.some((e) => e.kind === 'reading')).toBe(false);
  });

  it('says what the main model is told in each case', () => {
    const r = { text: 'Read as A.', questions: ['A or B?'] };
    expect(readingMessage(r, true, null)).toContain('The analyst read this and confirmed it.');
    expect(readingMessage(r, true, 'B')).toContain('the reply wins');
    expect(readingMessage({ text: 'Read as A.', questions: [] }, false, null)).toMatch(
      /Nobody was asked\. Keep to this reading\.$/,
    );
  });
});
