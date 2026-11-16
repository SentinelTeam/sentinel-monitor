import { describe, expect, it } from 'vitest';
import type { ResearchStep } from '../../api/contract';
import {
  type SearchView,
  TOOL_LABEL,
  detailLines,
  foundText,
  modelLine,
  seconds,
  spentSoFar,
  traceBlocks,
} from './research';

const at = '2026-11-13T08:00:00.000Z';
const steps: ResearchStep[] = [
  { at, spent: 0, kind: 'start', question: 'q', days: 7, capUsd: 0.25 },
  { at, spent: 0.004, kind: 'plan', text: 'Find the report.' },
  { at, spent: 0.004, kind: 'delegate', id: 1, question: 'Who reported it?' },
  { at, spent: 0.004, kind: 'delegate', id: 2, question: 'What does the original say?' },
  { at, spent: 0.01, kind: 'tool', delegate: 2, name: 'web_search', query: 'metr', found: ['w1', 'w2'] },
  { at, spent: 0.01, kind: 'tool', delegate: 1, name: 'search_items', query: 'metr report', found: ['n1'] },
  { at, spent: 0.02, kind: 'findings', delegate: 1, text: 'The Verge [n1].' },
  { at, spent: 0.03, kind: 'budget', message: 'writing the report now: the budget for searching is used up' },
];

describe('traceBlocks', () => {
  it('orders plan, searches and notes as they began, and gathers each search’s tools and findings under it', () => {
    const blocks = traceBlocks(steps);
    expect(blocks.map((b) => b.type)).toEqual(['plan', 'search', 'search', 'note']);
    const [, one, two] = blocks as [unknown, import('./research').SearchView, import('./research').SearchView];
    expect(one).toMatchObject({ id: 1, tools: [{ name: 'search_items', found: ['n1'] }], findings: 'The Verge [n1].' });
    expect(two).toMatchObject({ id: 2, tools: [{ name: 'web_search' }], findings: null }); // still going
  });

  it('is empty for a run that has not started', () => {
    expect(traceBlocks([])).toEqual([]);
  });

  it('ignores a tool call of a search it never saw start', () => {
    expect(
      traceBlocks([{ at, spent: 0, kind: 'tool', delegate: 9, name: 'web_search', query: 'x', found: [] }]),
    ).toEqual([]);
  });
});

describe('foundText', () => {
  it('says what a call found, by tool', () => {
    expect(foundText('web_search', ['w1', 'w2'])).toBe('2 web results');
    expect(foundText('web_search', ['w1'])).toBe('1 web result');
    expect(foundText('search_items', ['n1', 't2', 'p3'])).toBe('3 of our items');
    expect(foundText('search_items', [])).toBe('0 of our items');
  });
});

describe('spentSoFar', () => {
  it('is the later of what the row says and what the last event says', () => {
    expect(spentSoFar(steps, 0.02)).toBe(0.03);
    expect(spentSoFar([], 0)).toBe(0);
    expect(spentSoFar([], 0.05)).toBe(0.05);
  });
});

type ToolStep = Extract<ResearchStep, { kind: 'tool' }>;
const model = (over: Partial<Extract<ResearchStep, { kind: 'model' }>> = {}): ResearchStep => ({
  at,
  spent: 0.01,
  kind: 'model',
  role: 'searcher',
  model: 'deepseek/deepseek-v4-flash',
  ms: 2100,
  inputTokens: 1800,
  outputTokens: 90,
  costUsd: 0.0004,
  toolCalls: 1,
  ...over,
});
const items = {
  kind: 'items',
  window: 7,
  terms: ['metr', 'report'],
  embedMs: 120,
  vector: { ms: 90, candidates: 60, best: 0.812, worst: 0.52 },
  words: { ms: 70, candidates: 12 },
  merge: { bar: 0.51, kept: 14 },
  collapse: { before: 14, after: 12 },
  returned: 10,
  items: [{ key: 'n1', similarity: 0.81, via: 'both', copies: 1 }],
} satisfies NonNullable<ToolStep['detail']>;

describe('traceBlocks with the internals', () => {
  it('puts a searcher’s model turns and its tool details under its search, and the main model’s turns in the order they came', () => {
    const blocks = traceBlocks([
      model({ role: 'orchestrator', model: 'openai/gpt-6-sol', toolCalls: 2 }),
      { at, spent: 0.01, kind: 'plan', text: 'Find it.' },
      { at, spent: 0.01, kind: 'delegate', id: 1, question: 'Who?' },
      model({ delegate: 1 }),
      {
        at,
        spent: 0.02,
        kind: 'tool',
        delegate: 1,
        name: 'search_items',
        query: 'metr',
        found: ['n1'],
        ms: 340,
        detail: items,
      },
      model({ delegate: 1, toolCalls: 0 }),
    ]);
    expect(blocks.map((b) => b.type)).toEqual(['model', 'plan', 'search']);
    const search = blocks[2] as SearchView;
    expect(search.models.map((m) => m.toolCalls)).toEqual([1, 0]);
    expect(search.tools[0]).toMatchObject({ ms: 340, detail: { kind: 'items', returned: 10 } });
  });

  it('a run made before the details were recorded still reads (no model turns, no detail)', () => {
    const [search] = traceBlocks([
      { at, spent: 0, kind: 'delegate', id: 1, question: 'Who?' },
      { at, spent: 0, kind: 'tool', delegate: 1, name: 'web_search', query: 'x', found: [] },
    ]) as SearchView[];
    expect(search!.models).toEqual([]);
    expect(search!.tools[0]!.detail).toBeUndefined();
  });
});

describe('what the internals say', () => {
  it('times: milliseconds under a second, seconds with one decimal above', () => {
    expect([seconds(340), seconds(999), seconds(1000), seconds(4200)]).toEqual(['340 ms', '999 ms', '1.0 s', '4.2 s']);
  });

  it('a model turn in one line, with who, the model, the time, the tokens, the cost and the tools', () => {
    expect(
      modelLine({
        role: 'searcher',
        model: 'deepseek/deepseek-v4-flash',
        ms: 2100,
        inputTokens: 1800,
        outputTokens: 90,
        costUsd: 0.0004,
        toolCalls: 1,
      }),
    ).toBe('searcher (deepseek/deepseek-v4-flash) · 2.1 s · 1,800 tokens in, 90 out · $0.0004 · asked for 1 tool');
    expect(
      modelLine({ role: 'orchestrator', ms: 800, inputTokens: 5, outputTokens: 6, costUsd: 0, toolCalls: 0 }),
    ).toBe('main model · 800 ms · 5 tokens in, 6 out · $0.0000 · wrote words');
  });

  it('a search_items call stage by stage', () => {
    expect(detailLines(items)).toEqual([
      'the query turned into a vector: 120 ms',
      'by meaning: the 60 nearest, similarity 0.81 down to 0.52 (90 ms)',
      'by words (metr, report): 12 matches (70 ms)',
      'merged: similarity bar 0.51, 14 passed, copies of one headline merged 14 → 12; 10 returned',
    ]);
  });

  it('says plainly when nothing was found, and when the description had no usable word', () => {
    const lines = detailLines({
      ...items,
      terms: [],
      vector: { ms: 5, candidates: 0, best: null, worst: null },
      words: { ms: 1, candidates: 0 },
      collapse: { before: 0, after: 0 },
      merge: { bar: 0.35, kept: 0 },
      returned: 0,
      items: [],
    });
    expect(lines[1]).toBe('by meaning: nothing in the last 7 days (5 ms)');
    expect(lines[2]).toBe('by words (no usable word): 0 matches (1 ms)');
    expect(lines[3]).toBe('merged: similarity bar 0.35, 0 passed; 0 returned');
  });

  it('a web search: the number of results, the time and where they came from', () => {
    expect(
      detailLines({
        kind: 'web',
        ms: 410,
        results: [
          { key: 'w1', host: 'reuters.com' },
          { key: 'w2', host: 'reuters.com' },
          { key: 'w3', host: 'metr.org' },
        ],
      }),
    ).toEqual(['Brave: 3 results in 410 ms, from reuters.com, metr.org']);
  });
});

describe('the discussion tools', () => {
  it('say what they found in words and have a label', () => {
    expect(foundText('search_discussions', ['d1', 'd2'])).toBe('2 posts');
    expect(foundText('search_discussions', ['d1'])).toBe('1 post');
    expect(foundText('read_thread', ['d1', 'd2', 'd3'])).toBe('3 posts read');
    expect(TOOL_LABEL.search_discussions).toBe('discussions');
    expect(TOOL_LABEL.read_thread).toBe('thread');
  });

  it('show the words, the matches of each source and the replies read', () => {
    expect(
      detailLines({
        kind: 'talk',
        ms: 40,
        terms: ['metr', 'report'],
        candidates: { reddit: 12, twitter: 3, '4chan': 0 },
        returned: 5,
        results: [{ key: 'd1', source: 'r/singularity' }],
      }),
    ).toEqual([
      'by words (metr, report) in posts nobody reviewed: reddit 12, twitter 3, 4chan 0 matches (40 ms)',
      'kept the ones with enough of the words: 5 returned',
    ]);
    expect(detailLines({ kind: 'thread', ms: 1500, source: 'r/singularity', entries: 1 })).toEqual([
      'r/singularity: 1 reply read (1.5 s)',
    ]);
  });
});
