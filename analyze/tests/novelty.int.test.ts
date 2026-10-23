// The novelty worker's slice, on a real database (pgvector) and a fake embedding function that turns the words of a text into a vector,
// so that texts sharing words are close.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { seedQueue } from '../../test/analysis';
import { resetData } from '../../test/db';
import { NOVELTY } from '../config';
import { LlmError } from '../lib/llm-error';
import { forgetSkipped, noveltyOnce, noveltyText } from '../steps/novelty';

const h = vi.hoisted(() => ({ calls: 0, texts: [] as string[][], fail: null as unknown, cost: 0.0002 }));
vi.mock('../lib/embed', () => ({
  embedTexts: async (
    texts: string[],
    opts: { dimensions: number; onUsage?: (u: { costUsd: number; inputTokens: number; outputTokens: number }) => void },
  ) => {
    h.calls++;
    h.texts.push(texts);
    if (h.fail) throw h.fail;
    await opts.onUsage?.({ costUsd: h.cost, inputTokens: 10, outputTokens: 0 });
    return texts.map((t) => {
      const v = new Array<number>(opts.dimensions).fill(0);
      for (const w of t.toLowerCase().match(/\p{L}+/gu) ?? []) {
        let x = 0;
        for (const c of w) x = (x * 31 + c.charCodeAt(0)) % opts.dimensions;
        v[x] = (v[x] ?? 0) + 1;
      }
      const norm = Math.sqrt(v.reduce((s, y) => s + y * y, 0)) || 1;
      return v.map((y) => y / norm);
    });
  },
}));

const TANKER = 'The tankers are burning near the Strait of Hormuz and the fire is spreading, officials said.';
const TANKER_AGAIN = 'Tankers burn near the Strait of Hormuz and the fire is spreading, the officials said.';
const OTHER = 'The central bank of Brazil raised its interest rate for the third time this year, analysts said.';

// Kept items with the given titles and summaries, published `hoursAgo[i]` hours ago (default: in order, oldest first).
async function kept(items: { title: string; summary: string; hoursAgo?: number; state?: string }[]): Promise<number[]> {
  const ids = await seedQueue(items.length, 'ready');
  for (const [i, id] of ids.entries()) {
    const it = items[i]!;
    await sql`UPDATE analyzable_items SET summary = ${it.summary}, importance = 8, state = ${it.state ?? 'ready'} WHERE id = ${id}`;
    await sql`UPDATE news_articles SET title = ${it.title},
              published_at = now() - make_interval(hours => ${it.hoursAgo ?? items.length - i})
              WHERE id = (SELECT news_article_id FROM analyzable_items WHERE id = ${id})`;
  }
  return ids;
}
const vectors = () =>
  sql<
    { item_id: number; english: boolean; model: string }[]
  >`SELECT item_id::int, english, model FROM item_embeddings ORDER BY item_id`;
const scores = () =>
  sql<
    { item_id: number; nearest: number | null; similarity: number | null }[]
  >`SELECT item_id::int, nearest_item_id::int AS nearest, similarity FROM item_novelty ORDER BY item_id`;

describe('noveltyText', () => {
  it('is the title and the summary, cut to the length the settings say', () => {
    expect(noveltyText('Title', 'Summary')).toBe('Title. Summary');
    expect(noveltyText(null, 'Summary')).toBe('Summary');
    expect(noveltyText(null, 'x'.repeat(NOVELTY.itemChars + 50))).toHaveLength(NOVELTY.itemChars);
  });
});

describe('novelty worker', () => {
  beforeEach(async () => {
    await resetData();
    forgetSkipped();
    h.calls = 0;
    h.texts = [];
    h.fail = null;
    h.cost = 0.0002;
  });

  it('embeds the kept items and scores each against the English items published before it', async () => {
    const [a, b, c] = await kept([
      { title: 'Tanker fire', summary: TANKER },
      { title: 'Hormuz tankers burn', summary: TANKER_AGAIN },
      { title: 'Brazil rate', summary: OTHER },
    ]);
    expect(await noveltyOnce()).toBe(3);
    expect((await vectors()).map((v) => [v.item_id, v.english, v.model])).toEqual([
      [a, true, NOVELTY.model],
      [b, true, NOVELTY.model],
      [c, true, NOVELTY.model],
    ]);
    const s = await scores();
    expect(s.slice(0, 2).map((r) => [r.item_id, r.nearest])).toEqual([
      [a, null], // nothing earlier
      [b, a],
    ]);
    expect(s[2]!.item_id).toBe(c);
    expect(s[2]!.nearest).not.toBeNull(); // something earlier, though not alike
    expect(s[0]!.similarity).toBeNull();
    expect(s[1]!.similarity!).toBeGreaterThan(0.6); // the same story again
    expect(s[2]!.similarity!).toBeLessThan(0.5); // another story (the toy vectors share words like "the" and "said")
    expect(s[1]!.similarity!).toBeGreaterThan(s[2]!.similarity!);
  });

  it('orders by the time of publication, not by id: an item published earlier is the one nothing precedes', async () => {
    const [late, early] = await kept([
      { title: 'Tanker fire', summary: TANKER, hoursAgo: 1 },
      { title: 'Hormuz tankers burn', summary: TANKER_AGAIN, hoursAgo: 5 },
    ]);
    await noveltyOnce();
    const s = await scores();
    expect(s.find((r) => r.item_id === late)!.nearest).toBe(early);
    expect(s.find((r) => r.item_id === early)!.nearest).toBeNull();
  });

  it('orders items published at the same moment by id, so exactly one of two copies is the first', async () => {
    const [a, b] = await kept([
      { title: 'Tanker fire', summary: TANKER },
      { title: 'Hormuz tankers burn', summary: TANKER_AGAIN },
    ]);
    await sql`UPDATE news_articles SET published_at = '2026-10-01T12:00:00Z'`;
    await noveltyOnce();
    const s = await scores();
    expect(s.find((r) => r.item_id === a)!.nearest).toBeNull();
    expect(s.find((r) => r.item_id === b)!.nearest).toBe(a);
  });

  it('embeds a non-English item but does not score it, and does not use it as a neighbour', async () => {
    const [ru, en] = await kept([
      {
        title: 'Танкеры горят',
        summary: 'Танкеры горят у Ормузского пролива, сообщили власти, и огонь распространяется.',
      },
      { title: 'Hormuz tankers burn', summary: TANKER_AGAIN },
    ]);
    await noveltyOnce();
    expect((await vectors()).map((v) => [v.item_id, v.english])).toEqual([
      [ru, false],
      [en, true],
    ]);
    expect(await scores()).toEqual([{ item_id: en, nearest: null, similarity: null }]); // the Russian item is not a neighbour
  });

  it('reads only the kept items that have a summary', async () => {
    const [ready, reported] = await kept([
      { title: 'One', summary: TANKER },
      { title: 'Two', summary: OTHER, state: 'reported' },
    ]);
    await kept([
      { title: 'Not yet', summary: TANKER, state: 'pending_2' },
      { title: 'Rejected', summary: TANKER, state: 'rejected_2' },
    ]);
    expect(await noveltyOnce()).toBe(2);
    expect((await vectors()).map((v) => v.item_id)).toEqual([ready, reported]);
  });

  it('reads nothing the second time and makes no call', async () => {
    await kept([{ title: 'One', summary: TANKER }]);
    expect(await noveltyOnce()).toBe(1);
    const calls = h.calls;
    expect(await noveltyOnce()).toBe(0);
    expect(h.calls).toBe(calls);
    expect(await scores()).toHaveLength(1);
  });

  it('takes a batch at a time, oldest first, and the next batch is scored against the first', async () => {
    const n = NOVELTY.batch + 2;
    const ids = await kept(
      Array.from({ length: n }, (_, i) => ({ title: `Item ${i}`, summary: i % 2 ? TANKER : OTHER })),
    );
    expect(await noveltyOnce()).toBe(NOVELTY.batch);
    expect((await vectors()).map((v) => v.item_id)).toEqual(ids.slice(0, NOVELTY.batch));
    expect(await noveltyOnce()).toBe(2);
    const last = (await scores()).find((r) => r.item_id === ids[n - 1])!;
    expect(last.nearest).not.toBeNull(); // it has earlier items from the first batch to compare with
  });

  it('records what the call cost under the stage novelty', async () => {
    await kept([{ title: 'One', summary: TANKER }]);
    await noveltyOnce();
    const rows = await sql<
      { stage: string; model: string; cost_usd: string }[]
    >`SELECT stage, model, cost_usd::text FROM llm_spend`;
    expect(rows).toEqual([{ stage: 'novelty', model: NOVELTY.model, cost_usd: '0.000200' }]);
  });

  it('does nothing once the daily budget is spent', async () => {
    await kept([{ title: 'One', summary: TANKER }]);
    await sql`INSERT INTO llm_spend (stage, model, cost_usd) VALUES ('stage1', 'm', 5)`;
    expect(await noveltyOnce(5)).toBe(0);
    expect(h.calls).toBe(0);
    expect(await vectors()).toEqual([]);
  });

  it('throws when the provider fails, saves nothing, and does the batch the next time', async () => {
    await kept([{ title: 'One', summary: TANKER }]);
    h.fail = new LlmError('OpenRouter 503', 'provider');
    await expect(noveltyOnce()).rejects.toThrow('OpenRouter 503');
    expect(await vectors()).toEqual([]);
    h.fail = null;
    expect(await noveltyOnce()).toBe(1);
    expect(await vectors()).toHaveLength(1);
  });

  it('sets a batch aside after a bad answer instead of asking for it again and again', async () => {
    await kept([{ title: 'One', summary: TANKER }]);
    h.fail = new LlmError('no usable vector', 'answer');
    expect(await noveltyOnce()).toBe(1); // work was done: the next slice reads the next items
    h.fail = null;
    const calls = h.calls;
    expect(await noveltyOnce()).toBe(0);
    expect(h.calls).toBe(calls);
    expect(await vectors()).toEqual([]);
    forgetSkipped(); // what a restart does
    expect(await noveltyOnce()).toBe(1);
  });
});
