import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedQueue } from '../../test/analysis';
import { fake, resetFake } from '../../test/fake-llm';
import type { Search } from '../lib/brave';
import { findOriginals } from '../steps/originals';
import { ReportContent } from '../steps/report-schema';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

type Content = z.infer<typeof ReportContent>;

// A report content with one point listing the given items, which are tweets with no outside link; `ids` are real analyzable_items rows.
const contentOf = (ids: number[], over: Partial<Content['items'][string]> = {}): Content =>
  ReportContent.parse({
    version: 1,
    date: '2026-10-08',
    window: { start: '2026-10-07T06:00:00.000Z', end: '2026-10-08T06:00:00.000Z' },
    generatedAt: '2026-10-08T07:00:00.000Z',
    summary: '',
    top: [],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        points: [{ id: 'military.0', headline: 'H', text: 'T', items: ids.map(String) }],
      },
    ],
    items: Object.fromEntries(
      ids.map((id, n) => [
        String(id),
        {
          kind: 'tweet',
          source: '@Reuters',
          title: null,
          url: `https://x.com/Reuters/status/${id}`,
          discussionUrl: null,
          publishedAt: '2026-10-07T10:00:00.000Z',
          summary: 'Reuters reported that missiles hit Aden airport. More.',
          importance: 9 - n,
          scopes: ['military'],
          ...over,
        },
      ]),
    ),
    counts: { items: ids.length, points: 1, sections: 1 },
  });

const results = [
  {
    title: 'Missiles hit Aden airport',
    url: 'https://www.reuters.com/world/a/?utm_source=x',
    description: 'Two missiles.',
  },
  { title: 'A forum thread', url: 'https://www.reddit.com/r/x/comments/1/', description: '' },
  { title: 'Other article', url: 'https://other.test/b', description: '' },
];
const searches: string[] = [];
const search: Search = async (q) => {
  searches.push(q);
  return results;
};

describe('findOriginals', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
    searches.length = 0;
  });
  afterEach(() => {
    delete process.env.BRAVE_KEY;
  });

  it('links an item to the article the model picks, keeps its own page as the discussion, and marks it as found by search', async () => {
    const ids = await seedQueue(1, 'ready');
    const out = await findOriginals(contentOf(ids), { search });
    // the model is shown the results from outside Reddit only, so its 1 is the first of those
    expect(out.content.items[String(ids[0])]).toMatchObject({
      url: 'https://www.reuters.com/world/a/',
      discussionUrl: `https://x.com/Reuters/status/${ids[0]}`,
      urlFoundBy: 'search',
    });
    expect(out).toMatchObject({ searched: 1, found: 1 });
    expect(out.costUsd).toBeGreaterThan(0);
    expect(searches).toEqual(['Reuters reported that missiles hit Aden airport. More.']);
    expect((await sql`SELECT status, url, model FROM item_originals`)[0]).toMatchObject({
      status: 'found',
      url: 'https://www.reuters.com/world/a/',
    });
    // two rows: the search (half a cent, under the model name 'web') and the model call that picked the result
    const spend = await sql<{ model: string; cost: number }[]>`
      SELECT model, cost_usd::float AS cost FROM llm_spend WHERE stage = 'original' ORDER BY (model = 'web') DESC`;
    expect(spend).toHaveLength(2);
    expect(spend[0]).toEqual({ model: 'web', cost: 0.005 });
    expect(out.costUsd).toBeCloseTo(0.005 + spend[1]!.cost, 6);
  });

  it('leaves the item alone when the model says none, and remembers that', async () => {
    const ids = await seedQueue(1, 'ready');
    fake.originalChoice = 0;
    const out = await findOriginals(contentOf(ids), { search });
    expect(out.content.items[String(ids[0])]!.url).toBe(`https://x.com/Reuters/status/${ids[0]}`);
    expect(out.content.items[String(ids[0])]!.urlFoundBy).toBeUndefined();
    expect(out).toMatchObject({ searched: 1, found: 0 });
    expect((await sql`SELECT status, url FROM item_originals`)[0]).toMatchObject({ status: 'none', url: null });
  });

  it('does not search again for an item it decided before, and applies the earlier answer', async () => {
    const ids = await seedQueue(1, 'ready');
    await findOriginals(contentOf(ids), { search });
    searches.length = 0;
    const again = await findOriginals(contentOf(ids), { search });
    expect(searches).toEqual([]);
    expect(again).toMatchObject({ searched: 0, found: 1 });
    expect(again.content.items[String(ids[0])]!.url).toBe('https://www.reuters.com/world/a/');
  });

  it('leaves an item as it is, with no row, when the search fails, and goes on with the others', async () => {
    const ids = await seedQueue(2, 'ready');
    let n = 0;
    const flaky: Search = async (q) => {
      if (n++ === 0) throw new Error('Brave 429: rate limited');
      return search(q);
    };
    const log: string[] = [];
    const out = await findOriginals(contentOf(ids), { search: flaky, log: (m) => log.push(m) });
    expect(out.found).toBe(1);
    expect(log.join()).toContain('rate limited');
    expect(Number((await sql`SELECT count(*)::int AS n FROM item_originals`)[0]!.n)).toBe(1);
    // the search that failed is not counted
    expect(Number((await sql`SELECT count(*)::int AS n FROM llm_spend WHERE model = 'web'`)[0]!.n)).toBe(1);
  });

  it('shows the model no results from Reddit or Twitter, and records none when nothing is left', async () => {
    const ids = await seedQueue(1, 'ready');
    const onlySocial: Search = async () => [
      { title: 'thread', url: 'https://www.reddit.com/r/x/comments/1/', description: '' },
      { title: 'tweet', url: 'https://x.com/a/status/9', description: '' },
    ];
    const out = await findOriginals(contentOf(ids), { search: onlySocial });
    expect(out.found).toBe(0);
    expect((await sql`SELECT status FROM item_originals`)[0]!.status).toBe('none');
    // the search is counted, and there was no model call
    expect((await sql`SELECT model FROM llm_spend WHERE stage = 'original'`).map((r) => r.model)).toEqual(['web']);
  });

  it('does nothing without a key or a search, and for items that already have an article or are not tweets or Reddit', async () => {
    const ids = await seedQueue(1, 'ready');
    const c = contentOf(ids);
    expect(await findOriginals(c)).toMatchObject({ searched: 0, content: c }); // no BRAVE_KEY
    expect((await findOriginals(contentOf(ids, { url: 'https://www.reuters.com/a' }), { search })).searched).toBe(0);
    expect((await findOriginals(contentOf(ids, { kind: 'news_article', url: null }), { search })).searched).toBe(0);
    expect(searches).toEqual([]);
  });
});
