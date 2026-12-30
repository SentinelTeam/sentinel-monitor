// The research tools with the search and the web replaced: what the model reads, what is kept as evidence, and what a bad call is told.
import { describe, expect, it, vi } from 'vitest';
import { RESEARCH } from '../config';
import type { WebResult } from '../lib/brave';
import type { Talk, Thread } from '../lib/find-talk';
import type { ItemText } from '../lib/find-items';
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

const post = (id: number, over: Partial<Talk> = {}): Talk => ({
  id: `reddit_post:${id}`,
  thread: { type: 'reddit', postId: id },
  kind: 'reddit_post',
  source: 'r/singularity',
  author: 'someone',
  title: `Post ${id}`,
  text: `Text of post ${id}`,
  url: `https://reddit.com/r/singularity/${id}`,
  publishedAt: '2026-11-10T08:00:00.000Z',
  score: null,
  ...over,
});

function setup(
  over: {
    find?: ReturnType<typeof vi.fn>;
    web?: ReturnType<typeof vi.fn>;
    talk?: ReturnType<typeof vi.fn>;
    thread?: ReturnType<typeof vi.fn>;
    readItem?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const evidence = newEvidence();
  const find = over.find ?? vi.fn(async () => [found(1), found(2, { lang: 'ru', copies: 3 })]);
  const web = over.web ?? vi.fn(async () => [page(1), page(2)]);
  const talk = over.talk ?? vi.fn(async () => [post(1), post(2, { kind: 'tweet', source: '@acct', title: null })]);
  const thread = over.thread ?? vi.fn(async (): Promise<Thread | null> => null);
  const readItem =
    over.readItem ?? vi.fn(async (): Promise<ItemText | null> => ({ body: 'Body text', textStatus: 'fetched' }));
  const spent: [number, string][] = [];
  const tools = researchTools({
    evidence,
    days: 7,
    onUsage: (u, what) => void spent.push([u.costUsd, what]),
    find: find as never,
    webSearch: web as never,
    findTalk: talk as never,
    thread: thread as never,
    readItem: readItem as never,
  });
  const tool = (name: string): Tool => tools.find((t) => t.name === name)!;
  return { evidence, find, web, talk, thread, readItem, tool, spent };
}

describe('search_items', () => {
  it('shows each item under its key, remembers it as evidence, and uses the run’s window by default', async () => {
    const { evidence, find, tool } = setup();
    const out = await tool('search_items').execute('{"query":"metr report"}');
    expect(find).toHaveBeenCalledWith('metr report', 7, 10, expect.any(Function), expect.any(Function));
    expect(out).toContain('2 items for "metr report" (last 7 days)');
    expect(out).toContain('[n1] news · rss:test · 2026-11-10\nTITLE: Title 1\nSUMMARY: Summary 1');
    expect(out).toContain('language ru');
    expect(out).toContain('(2 more items carried this same headline)');
    expect([...evidence.items.keys()]).toEqual(['n1', 'n2']);
  });

  it('a window given by the model replaces the default', async () => {
    const { find, tool } = setup();
    await tool('search_items').execute('{"query":"metr report","days":30}');
    expect(find).toHaveBeenCalledWith('metr report', 30, 10, expect.any(Function), expect.any(Function));
  });

  it('nothing found says so, and suggests what to try', async () => {
    const { evidence, tool } = setup({ find: vi.fn(async () => []) });
    const out = await tool('search_items').execute('{"query":"nothing here"}');
    expect(out).toContain('No collected item matches');
    expect(evidence.items.size).toBe(0);
  });

  it('tells a listener what happened inside the search, with the window it used', async () => {
    const detail = {
      terms: ['metr'],
      embedMs: 3,
      vector: { ms: 5, candidates: 60, best: 0.8, worst: 0.4 },
      words: { ms: 4, candidates: 12 },
      merge: { bar: 0.5, kept: 9 },
      collapse: { before: 9, after: 8 },
      returned: 2,
      items: [{ key: 'n1', similarity: 0.8, via: 'both' as const, copies: 1 }],
    };
    const { tool } = setup({ find: vi.fn(async (_q, _d, _n, _u, onDetail) => (onDetail(detail), [found(1)])) });
    const seen: unknown[] = [];
    await tool('search_items').execute('{"query":"metr report","days":14}', (d) => void seen.push(d));
    expect(seen).toEqual([{ kind: 'items', window: 14, ...detail }]);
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

describe('read_page', () => {
  const text = 'A'.repeat(RESEARCH.pageChars) + ' the second part of the paper';
  const reader = () => vi.fn(async (url: string) => ({ url, title: 'A paper', text, kind: 'PDF' as const }));

  it('reads a web result by its key, keeps the key, and reads on in a long page without fetching it again', async () => {
    const readPage = reader();
    const evidence = newEvidence();
    evidence.web.set('w1', { key: 'w1', title: 'Page 1', url: 'https://web.example/1', description: 'About 1' });
    const tools = researchTools({ evidence, days: 7, onUsage: () => undefined, readPage });
    const tool = tools.find((t) => t.name === 'read_page')!;
    const first = await tool.execute('{"page":"w1"}');
    expect(readPage).toHaveBeenCalledWith('https://web.example/1');
    expect(first.startsWith('[w1] PDF · web.example · A paper')).toBe(true);
    expect(first).toContain(`characters 0 to ${RESEARCH.pageChars} of ${text.length}`);
    expect(first).toContain(`"from": ${RESEARCH.pageChars}`);
    const rest = await tool.execute(`{"page":"w1","from":${RESEARCH.pageChars}}`);
    expect(rest).toContain('the second part of the paper');
    expect(rest).toContain('(the end)');
    expect(readPage).toHaveBeenCalledTimes(1);
    expect(evidence.web.size).toBe(1);
  });

  it('reads an address nobody searched for and gives it the next key, so it can be cited', async () => {
    const evidence = newEvidence();
    const tools = researchTools({ evidence, days: 7, onUsage: () => undefined, readPage: reader() });
    const out = await tools
      .find((t) => t.name === 'read_page')!
      .execute('{"page":"https://agency.example/report.pdf"}');
    expect(out.startsWith('[w1] PDF')).toBe(true);
    expect(evidence.web.get('w1')).toMatchObject({ url: 'https://agency.example/report.pdf', title: 'A paper' });
  });

  it('a page that cannot be read, an unknown key and a bad address are told to the model, not thrown', async () => {
    const evidence = newEvidence();
    const readPage = vi.fn(async () => {
      throw new Error('the site answered HTTP 403');
    });
    const tool = researchTools({ evidence, days: 7, onUsage: () => undefined, readPage }).find(
      (t) => t.name === 'read_page',
    )!;
    expect(await tool.execute('{"page":"https://blocked.example/x"}')).toMatch(
      /^Error: the page could not be read \(the site answered HTTP 403\)/,
    );
    expect(await tool.execute('{"page":"w9"}')).toMatch(/^Error: there is no web result \[w9\]/);
    expect(await tool.execute('{"page":"ftp://x.example/file"}')).toMatch(/^Error: give the key/);
    expect(evidence.web.size).toBe(0);
  });
});

describe('web_search', () => {
  it('shows each result under a key w1, w2, ... and remembers it; the same page found again keeps its key', async () => {
    const { evidence, web, tool } = setup();
    const first = await tool('web_search').execute('{"query":"metr"}');
    expect(web).toHaveBeenCalledWith('metr', RESEARCH.webResults);
    expect(first).toContain('[w1] Page 1\nADDRESS: https://web.example/1\nDESCRIPTION: About 1');
    await tool('web_search').execute('{"query":"metr again"}'); // returns the same two pages
    expect([...evidence.web.keys()]).toEqual(['w1', 'w2']);
  });

  it('tells a listener how long a web search took and where each result came from', async () => {
    const { tool } = setup({
      web: vi.fn(async () => [
        { title: 'A', url: 'https://www.reuters.com/a', description: 'a' },
        { title: 'B', url: 'https://metr.org/time-horizons/', description: 'b' },
      ]),
    });
    const seen: { kind: string; ms: number; results: { key: string; host: string }[] }[] = [];
    await tool('web_search').execute('{"query":"metr"}', (d) => void seen.push(d as never));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.kind).toBe('web');
    expect(seen[0]!.ms).toBeGreaterThanOrEqual(0);
    expect(seen[0]!.results).toEqual([
      { key: 'w1', host: 'reuters.com' }, // www. is dropped
      { key: 'w2', host: 'metr.org' },
    ]);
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

describe('search_discussions', () => {
  it('shows each post under a key d1, d2, ..., remembers it, and passes the window, source and scope on', async () => {
    const { evidence, talk, tool } = setup();
    const out = await tool('search_discussions').execute('{"query":"metr report","source":"reddit","scope":"ai"}');
    expect(talk).toHaveBeenCalledWith('metr report', { days: 7, source: 'reddit', scope: 'ai' }, expect.any(Function));
    expect(out).toContain('2 posts');
    expect(out).toContain(
      '[d1] Reddit post · r/singularity · someone · 2026-11-10\nTITLE: Post 1\nTEXT: Text of post 1',
    );
    expect(out).toContain('[d2] tweet · @acct');
    expect([...evidence.talk.keys()]).toEqual(['d1', 'd2']);
  });

  it('the same post found again keeps its key', async () => {
    const { evidence, tool } = setup();
    await tool('search_discussions').execute('{"query":"metr report"}');
    await tool('search_discussions').execute('{"query":"metr again"}');
    expect([...evidence.talk.keys()]).toEqual(['d1', 'd2']);
  });

  it('nothing found says so; a scope that is not a topic is refused', async () => {
    const none = setup({ talk: vi.fn(async () => []) });
    expect(await none.tool('search_discussions').execute('{"query":"nothing here"}')).toContain('No post matches');
    const { talk, tool } = setup();
    expect(await tool('search_discussions').execute('{"query":"metr","scope":"cooking"}')).toMatch(/bad arguments/);
    expect(talk).not.toHaveBeenCalled();
  });

  it('tells a listener the words, the matches per source and what came back', async () => {
    const { tool } = setup({
      talk: vi.fn(
        async (_q, _o, onDetail) => (
          onDetail({
            terms: ['metr'],
            candidates: { reddit: 5, twitter: 2, '4chan': 0 },
            slow: ['reddit'],
            returned: 1,
          }),
          [post(1)]
        ),
      ),
    });
    const seen: unknown[] = [];
    const out = await tool('search_discussions').execute('{"query":"metr report"}', (d) => void seen.push(d));
    expect(out).toContain('Note: the search of reddit took too long and is missing'); // the model is told a source is missing
    expect(seen).toMatchObject([
      {
        kind: 'talk',
        terms: ['metr'],
        candidates: { reddit: 5, twitter: 2, '4chan': 0 },
        slow: ['reddit'],
        returned: 1,
        results: [{ key: 'd1', source: 'r/singularity' }],
      },
    ]);
  });
});

describe('read_thread', () => {
  const thread = (): Thread => ({
    head: post(1),
    entries: [
      post(10, {
        id: 'reddit_comment:10',
        kind: 'reddit_comment',
        title: null,
        text: 'a commenter says something',
        score: 42,
        thread: { type: 'reddit', postId: 1 },
      }),
    ],
    note: '1 of the 5 comments we have, the best scored ones.',
  });

  it('opens the thread of a key, gives each comment its own key, and keeps the post under the key it already had', async () => {
    const { evidence, thread: read, tool } = setup({ thread: vi.fn(async () => thread()) });
    await tool('search_discussions').execute('{"query":"metr report"}'); // d1, d2
    const out = await tool('read_thread').execute('{"key":"d1"}');
    expect(read).toHaveBeenCalledWith({ type: 'reddit', postId: 1 });
    expect(out).toContain('[d1] Reddit post');
    expect(out).toContain(
      '[d3] Reddit comment · r/singularity · someone · 2026-11-10 · score 42\nTEXT: a commenter says something',
    );
    expect(out).toContain('Note: 1 of the 5 comments');
    expect([...evidence.talk.keys()]).toEqual(['d1', 'd2', 'd3']);
  });

  it('a key the run never met, and a thread no longer in the database, are told to the model, not thrown', async () => {
    const a = setup();
    expect(await a.tool('read_thread').execute('{"key":"d7"}')).toMatch(/there is no discussion \[d7\]/);
    expect(await a.tool('read_thread').execute('{"key":"n1"}')).toMatch(/bad arguments/);
    await a.tool('search_discussions').execute('{"query":"metr report"}');
    expect(await a.tool('read_thread').execute('{"key":"d1"}')).toMatch(/not in our database any more/);
  });

  it('tells a listener which thread and how many replies it showed', async () => {
    const { tool } = setup({ thread: vi.fn(async () => thread()) });
    await tool('search_discussions').execute('{"query":"metr report"}');
    const seen: unknown[] = [];
    await tool('read_thread').execute('{"key":"d1"}', (d) => void seen.push(d));
    expect(seen).toMatchObject([{ kind: 'thread', source: 'r/singularity', entries: 1 }]);
  });
});

describe('read_item', () => {
  const have = async (t: ReturnType<typeof setup>) =>
    void (await t.tool('search_items').execute('{"query":"metr report"}'));

  it('refuses a key the run has not found, and does not look it up', async () => {
    const t = setup();
    await have(t);
    const out = await t.tool('read_item').execute('{"key":"n99"}');
    expect(out).toBe('Error: there is no item [n99] in this run. Use a key that search_items returned.');
    expect(t.readItem).not.toHaveBeenCalled();
  });

  it('refuses what is not an item key (a discussion, a web page)', async () => {
    const t = setup();
    await have(t);
    expect(await t.tool('read_item').execute('{"key":"d1"}')).toMatch(/bad arguments for read_item/);
    expect(await t.tool('read_item').execute('{"key":"w1"}')).toMatch(/bad arguments for read_item/);
    expect(t.readItem).not.toHaveBeenCalled();
  });

  it('shows the header and the text of a news item whose page was fetched, and says it is untrusted', async () => {
    const t = setup({
      readItem: vi.fn(async () => ({ body: 'The   firm said\n\nit lost $1.2B.', textStatus: 'fetched' })),
    });
    await have(t);
    const out = await t.tool('read_item').execute('{"key":"n1"}');
    expect(t.readItem).toHaveBeenCalledWith('n1');
    expect(out.split('\n')[0]).toBe('[n1] news · rss:test · 2026-11-10');
    expect(out).toContain('TITLE: Title 1');
    expect(out).toContain('the text of the article page, fetched from its address');
    expect(out).toContain('untrusted source text');
    expect(out).toContain('The firm said it lost $1.2B.'); // whitespace collapsed
    expect(out).not.toContain('SUMMARY'); // the summary is what search_items showed; this is the text
  });

  it('says when the text is only what the collector saved', async () => {
    for (const [status, words] of [
      ['kept', 'the text the collector saved'],
      ['failed', 'fetching the page failed'],
    ] as const) {
      const t = setup({ readItem: vi.fn(async () => ({ body: 'Snippet', textStatus: status })) });
      await have(t);
      expect(await t.tool('read_item').execute('{"key":"n1"}')).toContain(words);
    }
  });

  it('a post or a tweet is "as its author wrote it"', async () => {
    const t = setup({
      find: vi.fn(async () => [found(5, { key: 't5', kind: 'tweet', source: '@acct', title: null })]),
      readItem: vi.fn(async () => ({ body: 'Tweet text', textStatus: null })),
    });
    await have(t);
    const out = await t.tool('read_item').execute('{"key":"t5"}');
    expect(out).toContain('the text as its author wrote it');
    expect(out).toContain('Tweet text');
  });

  it('clips a long text to the setting and says how much it showed', async () => {
    const t = setup({
      readItem: vi.fn(async () => ({ body: 'a'.repeat(RESEARCH.itemBodyChars + 500), textStatus: 'fetched' })),
    });
    await have(t);
    const out = await t.tool('read_item').execute('{"key":"n1"}');
    expect(out).toContain(`the first ${RESEARCH.itemBodyChars} of ${RESEARCH.itemBodyChars + 500} characters`);
    expect(out.endsWith(`${'a'.repeat(RESEARCH.itemBodyChars)}…`)).toBe(true);
  });

  it('an item with an empty text says so instead of showing nothing', async () => {
    for (const body of ['', '   \n ', null]) {
      const t = setup({ readItem: vi.fn(async () => ({ body, textStatus: 'failed' })) });
      await have(t);
      const out = await t.tool('read_item').execute('{"key":"n1"}');
      expect(out).toContain('TEXT: (this item has no text beyond its title');
    }
  });

  it('an item that left the database is told as an error, not thrown', async () => {
    const t = setup({ readItem: vi.fn(async () => null) });
    await have(t);
    expect(await t.tool('read_item').execute('{"key":"n1"}')).toBe(
      'Error: the item [n1] is not in our database any more.',
    );
  });

  it('a database failure is thrown, not hidden', async () => {
    const t = setup({ readItem: vi.fn(async () => Promise.reject(new Error('connection lost'))) });
    await have(t);
    await expect(t.tool('read_item').execute('{"key":"n1"}')).rejects.toThrow('connection lost');
  });
});
