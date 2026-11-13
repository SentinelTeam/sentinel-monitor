// The research tools with the search and the web replaced: what the model reads, what is kept as evidence, and what a bad call is told.
import { describe, expect, it, vi } from 'vitest';
import type { WebResult } from '../lib/brave';
import type { Found } from '../lib/lookup';
import { type Tool, newEvidence, researchTools } from '../research/tools';

const found = (id: number, over: Partial<Found> = {}): Found => ({
  key: `n${id}`,
  kind: 'news_article',
  source: 'rss:test',
  title: `Title ${id}`,
  summary: `Summary ${id}`,
  url: `https://example.org/${id}`,
  discussionUrl: null,
  publishedAt: '2026-11-10T08:00:00.000Z',
  lang: 'en',
  similarity: 0.6,
  copies: 1,
  ...over,
});
const page = (n: number): WebResult => ({
  title: `Page ${n}`,
  url: `https://web.example/${n}`,
  description: `About ${n}`,
});

function setup(over: { find?: ReturnType<typeof vi.fn>; web?: ReturnType<typeof vi.fn> } = {}) {
  const evidence = newEvidence();
  const find = over.find ?? vi.fn(async () => [found(1), found(2, { lang: 'ru', copies: 3 })]);
  const web = over.web ?? vi.fn(async () => [page(1), page(2)]);
  const spent: [number, string][] = [];
  const tools = researchTools({
    evidence,
    days: 7,
    onUsage: (u, what) => void spent.push([u.costUsd, what]),
    find: find as never,
    webSearch: web as never,
  });
  const tool = (name: string): Tool => tools.find((t) => t.name === name)!;
  return { evidence, find, web, tool, spent };
}

describe('search_items', () => {
  it('shows each item under its key, remembers it as evidence, and uses the run’s window by default', async () => {
    const { evidence, find, tool } = setup();
    const out = await tool('search_items').execute('{"query":"metr report"}');
    expect(find).toHaveBeenCalledWith('metr report', 7, 10, expect.any(Function));
    expect(out).toContain('2 items for "metr report" (last 7 days)');
    expect(out).toContain('[n1] news · rss:test · 2026-11-10\nTITLE: Title 1\nSUMMARY: Summary 1');
    expect(out).toContain('language ru');
    expect(out).toContain('(2 more items carried this same headline)');
    expect([...evidence.items.keys()]).toEqual(['n1', 'n2']);
  });

  it('a window given by the model replaces the default', async () => {
    const { find, tool } = setup();
    await tool('search_items').execute('{"query":"metr report","days":30}');
    expect(find).toHaveBeenCalledWith('metr report', 30, 10, expect.any(Function));
  });

  it('nothing found says so, and suggests what to try', async () => {
    const { evidence, tool } = setup({ find: vi.fn(async () => []) });
    const out = await tool('search_items').execute('{"query":"nothing here"}');
    expect(out).toContain('No collected item matches');
    expect(evidence.items.size).toBe(0);
  });

  it('bad arguments are answered with what was wrong, not thrown', async () => {
    const { find, tool } = setup();
    expect(await tool('search_items').execute('not json')).toMatch(/not valid JSON.*\{"query"/);
    expect(await tool('search_items').execute('{"query":"x"}')).toMatch(/bad arguments for search_items/);
    expect(await tool('search_items').execute('{"query":"metr","days":99}')).toMatch(/bad arguments/);
    expect(find).not.toHaveBeenCalled();
  });

  it('a failure that is not the model’s (the database) is thrown, not hidden', async () => {
    const { tool } = setup({ find: vi.fn(async () => Promise.reject(new Error('connection lost'))) });
    await expect(tool('search_items').execute('{"query":"metr report"}')).rejects.toThrow('connection lost');
  });
});

describe('web_search', () => {
  it('shows each result under a key w1, w2, ... and remembers it; the same page found again keeps its key', async () => {
    const { evidence, web, tool } = setup();
    const first = await tool('web_search').execute('{"query":"metr"}');
    expect(web).toHaveBeenCalledWith('metr', 6);
    expect(first).toContain('[w1] Page 1\nADDRESS: https://web.example/1\nDESCRIPTION: About 1');
    await tool('web_search').execute('{"query":"metr again"}'); // returns the same two pages
    expect([...evidence.web.keys()]).toEqual(['w1', 'w2']);
  });

  it('a web search is charged to the run, also when it finds nothing; one that fails is not', async () => {
    const a = setup();
    await a.tool('web_search').execute('{"query":"metr"}');
    expect(a.spent).toEqual([[0.005, 'web']]);
    const b = setup({ web: vi.fn(async () => []) });
    await b.tool('web_search').execute('{"query":"metr"}');
    expect(b.spent).toEqual([[0.005, 'web']]);
    const c = setup({ web: vi.fn(async () => Promise.reject(new Error('down'))) });
    await c.tool('web_search').execute('{"query":"metr"}');
    expect(c.spent).toEqual([]);
  });

  it('a web search that fails is told to the model, which goes on without it', async () => {
    const { tool } = setup({ web: vi.fn(async () => Promise.reject(new Error('BRAVE_KEY is not set'))) });
    const out = await tool('web_search').execute('{"query":"metr"}');
    expect(out).toMatch(/^Error: web search is not available \(BRAVE_KEY is not set\)/);
  });

  it('no results is said plainly', async () => {
    const { evidence, tool } = setup({ web: vi.fn(async () => []) });
    expect(await tool('web_search').execute('{"query":"metr"}')).toContain('No web results');
    expect(evidence.web.size).toBe(0);
  });
});
