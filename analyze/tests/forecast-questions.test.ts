// Forecasting questions with a scripted model and a fake tool: the steps, the limits, what a bad answer is told, and the rating file.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type Deps,
  type Seed,
  FORECAST,
  addDays,
  askJson,
  forStoryline,
  passes,
  ratingSheet,
  readJson,
} from '../forecast/questions';
import type { ChatMessage, ToolCall, ToolTurn } from '../lib/openrouter';
import type { Found } from '../lib/lookup';
import { type Tool, defineTool } from '../research/tools';

const TODAY = '2026-12-18';
const seed: Seed = {
  id: 'military.1',
  headline: 'Border clashes widen',
  text: 'Fighting spread to a second province.',
  severity: 8,
  regions: ['Freedonia'],
  dates: ['2026-12-12', '2026-12-17'],
};

// ── a scripted model: a queue of turns, each words (an object is sent as JSON) or tool calls ──────────────────────────────────────────
type Step = { say?: unknown; calls?: { name: string; arguments: unknown }[] };
function setup(script: Step[]) {
  const queue = [...script];
  const seen: { toolChoice?: string; messages: ChatMessage[] }[] = [];
  const searched: string[] = [];
  const deps: Deps = {
    today: TODAY,
    prompts: { draft: 'DRAFT', refine: 'REFINE', verify: 'VERIFY', baseline: 'BASELINE' },
    async turn(o) {
      seen.push({ toolChoice: o.toolChoice, messages: [...o.messages] });
      const step = queue.shift();
      if (!step) throw new Error('the test scripted no more turns');
      const content =
        step.say === undefined ? null : typeof step.say === 'string' ? step.say : JSON.stringify(step.say);
      const toolCalls: ToolCall[] = (step.calls ?? []).map((c, i) => ({
        id: `call${seen.length}-${i}`,
        name: c.name,
        arguments: JSON.stringify(c.arguments),
      }));
      const turn: ToolTurn = {
        content,
        toolCalls,
        message: { role: 'assistant', content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      };
      return turn;
    },
    makeTools(evidence): Tool[] {
      return [
        defineTool({
          name: 'search_items',
          description: 'search',
          parameters: z.object({ query: z.string().min(3) }),
          example: '{"query":"x"}',
          async run({ query }) {
            searched.push(query);
            evidence.items.set('n12', {
              key: 'n12',
              source: 'rss:bbc',
              publishedAt: '2026-12-17T08:00:00Z',
              title: 'Talks set for January',
              summary: 'Both sides agreed to meet.',
            } as Found);
            return '[n12] news · rss:bbc · 2026-12-17\nTITLE: Talks set for January';
          },
        }),
      ];
    },
  };
  return { deps, seen, searched, left: () => queue.length };
}

const refined = (over: Record<string, unknown> = {}) => ({
  title: 'Will Freedonia and Sylvania sign a ceasefire between 2026-12-18 and 2027-01-20 (UTC)?',
  background: 'Fighting spread to a second province this week; talks are set for January.',
  start: TODAY,
  deadline: '2027-01-20',
  resolution: 'Yes if both governments sign a ceasefire text in the window, according to Reuters or AP.',
  sources: [{ name: 'Reuters', url: null }],
  used: ['n12'],
  ...over,
});
const verdict = (over: Record<string, unknown> = {}) => ({
  meaningful: 'great',
  unambiguous: 'great',
  resolvable: 'yes',
  probability: 20,
  reason: 'Clear and open.',
  ...over,
});

describe('readJson', () => {
  const schema = z.object({ a: z.number() });
  it('reads the object out of a code fence and the words around it', () => {
    expect(readJson('Here it is:\n```json\n{"a": 1}\n```', schema)).toEqual({ ok: true, value: { a: 1 } });
  });
  it('says what is wrong with an answer it cannot use', () => {
    expect(readJson('no object here', schema)).toMatchObject({ ok: false, error: 'it holds no JSON object' });
    expect(readJson('{"a": }', schema)).toMatchObject({ ok: false, error: 'it is not valid JSON' });
    expect(readJson('{"a": "x"}', schema).ok).toBe(false);
    expect(readJson(null, schema).ok).toBe(false);
  });
});

describe('askJson', () => {
  const schema = z.object({ a: z.number() });
  const start = (): ChatMessage[] => [{ role: 'user', content: 'go' }];

  it('sends a bad answer back with what was wrong, and takes the next one', async () => {
    const { deps, seen } = setup([{ say: 'I think the answer is one.' }, { say: { a: 1 } }]);
    await expect(askJson(deps, schema, start(), [])).resolves.toEqual({ a: 1 });
    expect(seen[1]!.messages.at(-1)!.content).toContain('could not be used: it holds no JSON object');
  });

  it('fails after too many bad answers', async () => {
    const { deps } = setup(Array.from({ length: FORECAST.badAnswers }, () => ({ say: 'no' })));
    await expect(askJson(deps, schema, start(), [])).rejects.toThrow(/no usable answer after 3 tries/);
  });

  it('answers the tool calls over the limit with an error, then asks for the answer without tools', async () => {
    const calls = Array.from({ length: FORECAST.agentToolCalls + 2 }, (_, i) => ({
      name: 'search_items',
      arguments: { query: `query ${i}` },
    }));
    const { deps, seen, searched } = setup([{ calls }, { say: { a: 2 } }]);
    const tools = deps.makeTools({ items: new Map(), web: new Map(), talk: new Map() });
    await expect(askJson(deps, schema, start(), tools)).resolves.toEqual({ a: 2 });
    expect(searched).toHaveLength(FORECAST.agentToolCalls);
    const second = seen[1]!;
    expect(second.toolChoice).toBe('none');
    expect(second.messages.at(-1)!.content).toContain('No more searching');
    expect(second.messages.filter((m) => m.role === 'tool' && m.content.includes('no more tool calls'))).toHaveLength(
      2,
    );
  });

  it('tells the model when it calls a tool that does not exist', async () => {
    const { deps, seen } = setup([{ calls: [{ name: 'open_page', arguments: {} }] }, { say: { a: 3 } }]);
    const tools = deps.makeTools({ items: new Map(), web: new Map(), talk: new Map() });
    await askJson(deps, schema, start(), tools);
    expect(seen[1]!.messages.at(-1)!.content).toBe('Error: there is no tool named open_page.');
  });
});

describe('forStoryline', () => {
  it('drafts, refines and verifies, then does the same for the baseline', async () => {
    const { deps, seen, left } = setup([
      { calls: [{ name: 'search_items', arguments: { query: 'ceasefire talks' } }] }, // draft: searches
      { say: { questions: [{ question: 'Will they sign a ceasefire?', rationale: 'Talks are set.' }] } },
      { say: refined() }, // refine
      { say: verdict() }, // verify
      { say: { questions: [refined({ title: 'Will the fighting reach the capital by 2027-01-20?', used: [] })] } }, // baseline
      { say: verdict({ unambiguous: 'meh' }) },
    ]);
    const out = await forStoryline(seed, deps);
    expect(left()).toBe(0);
    expect(out.errors).toEqual([]);
    expect(out.drafts).toHaveLength(1);

    const [mine, base] = out.questions;
    expect(mine).toMatchObject({
      origin: 'pipeline',
      storyline: 'military.1',
      draft: 'Will they sign a ceasefire?',
      kept: true,
    });
    expect(mine!.used).toEqual([{ key: 'n12', what: 'rss:bbc · 2026-12-17 · Talks set for January' }]);
    expect(mine!.problems).toEqual([]);
    expect(mine!.id).toBe(mine!.hash.slice(0, 10));
    expect(base).toMatchObject({ origin: 'baseline', kept: false, used: [] });

    // the draft is told the window and the storyline; the refine is told the rough question; only the agents get tools
    const first = seen[0]!.messages;
    expect(first[0]!.content).toBe('DRAFT');
    expect(first[1]!.content).toContain(`its deadline is between ${addDays(TODAY, 14)} and ${addDays(TODAY, 56)}`);
    expect(first[1]!.content).toContain('STORYLINE: Border clashes widen');
    expect(seen[2]!.messages[1]!.content).toContain('ROUGH QUESTION: Will they sign a ceasefire?');
    // the baseline alone has no tools
    expect(seen.map((s) => s.toolChoice)).toEqual(['auto', 'auto', 'auto', 'auto', 'none', 'auto']);
    expect(out.steps.map((s) => [s.step, s.calls.length])).toEqual([
      ['draft', 1],
      ['refine 1', 0],
      ['verify 1', 0],
      ['baseline', 0],
      ['verify baseline 1', 0],
    ]);
  });

  it('keeps a question with what is wrong with it: a key never retrieved, a deadline outside the window', async () => {
    const { deps } = setup([
      { say: { questions: [{ question: 'Will they sign a ceasefire?', rationale: 'Talks are set.' }] } },
      { say: refined({ used: ['[n99]'], deadline: '2026-12-25', sources: [] }) },
      { say: verdict() },
      { say: { questions: [] } },
    ]);
    const out = await forStoryline(seed, deps);
    expect(out.questions[0]!.used).toEqual([]);
    expect(out.questions[0]!.problems).toEqual([
      'the deadline is under 14 days away (2026-12-25)',
      'it names no resolution source',
      'it cites n99, which was never retrieved',
    ]);
  });

  it('goes on when a step fails, and keeps only the drafts it may', async () => {
    const drafts = Array.from({ length: FORECAST.drafts + 2 }, (_, i) => ({
      question: `Will thing ${i} happen soon?`,
      rationale: 'r',
    }));
    const { deps } = setup([
      { say: { questions: drafts } },
      ...Array.from({ length: FORECAST.badAnswers }, () => ({ say: 'not json' })), // refine 1 fails
      { say: refined() },
      { say: verdict() }, // refine 2 and its verdict
      { say: refined({ title: 'Will a third thing happen between 2026-12-18 and 2027-01-20?' }) },
      ...Array.from({ length: FORECAST.badAnswers }, () => ({ say: 'not json' })), // verify 3 fails
      { say: { questions: [] } },
    ]);
    const out = await forStoryline(seed, deps);
    expect(out.drafts).toHaveLength(FORECAST.drafts);
    expect(out.errors.map((e) => e.split(':')[0])).toEqual(['refine 1', 'verify 3']);
    expect(out.questions.map((q) => q.kept)).toEqual([true, undefined]);
  });
});

describe('passes', () => {
  it('wants good or better on both checks, a source it trusts, and a probability that is not near 0 or 100', () => {
    expect(passes(verdict() as never)).toBe(true);
    expect(passes(verdict({ meaningful: 'good', unambiguous: 'good' }) as never)).toBe(true);
    expect(passes(verdict({ meaningful: 'meh' }) as never)).toBe(false);
    expect(passes(verdict({ resolvable: 'probably_yes' }) as never)).toBe(false);
    expect(passes(verdict({ probability: 95 }) as never)).toBe(false);
    expect(passes(verdict({ probability: 5 }) as never)).toBe(false);
  });
});

describe('ratingSheet', () => {
  it('shows every question and nothing that says where it came from or what the verifier thought', async () => {
    const { deps } = setup([
      { say: { questions: [{ question: 'Will they sign a ceasefire?', rationale: 'Talks are set.' }] } },
      { say: refined() },
      { say: verdict({ reason: 'SECRET-REASON' }) },
      { say: { questions: [refined({ title: 'Will the fighting reach the capital by 2027-01-20?', used: [] })] } },
      { say: verdict() },
    ]);
    const out = await forStoryline(seed, deps);
    const sheet = ratingSheet([out], '2026-12-11');
    expect(sheet).toContain('2 questions from 1 storylines');
    for (const q of out.questions) expect(sheet).toContain(q.title);
    expect(sheet).toContain('storyline: Border clashes widen');
    expect(sheet).toContain('Reuters');
    expect(sheet).not.toMatch(/pipeline|baseline|SECRET-REASON|probability|great/);
    // ordered by id, not by origin
    const order = out.questions.map((q) => q.id).sort();
    expect(sheet.indexOf(order[0]!)).toBeLessThan(sheet.indexOf(order[1]!));
  });
});
