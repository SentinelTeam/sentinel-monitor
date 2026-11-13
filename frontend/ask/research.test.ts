import { describe, expect, it } from 'vitest';
import type { ResearchStep } from '../../api/contract';
import { foundText, spentSoFar, traceBlocks } from './research';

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
