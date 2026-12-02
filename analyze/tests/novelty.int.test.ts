// The novelty worker's slice, on a real database (pgvector) and a fake embedding function that turns the words of a text into a vector,
// so that texts sharing words are close.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { seedChanThread, seedQueue } from '../../test/analysis';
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
const COMMODITY_CHAN =
  'Wheat futures in Chicago fell sharply on Tuesday after a bumper harvest was reported in Canada.';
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

  it('marks each embedded item (embedded_at), which is what the next read goes by', async () => {
    const ids = await kept([
      { title: 'A', summary: TANKER },
      { title: 'B', summary: OTHER },
    ]);
    const marked = () =>
      sql<
        { n: number }[]
      >`SELECT count(*)::int AS n FROM analyzable_items WHERE id = ANY(${ids}::bigint[]) AND embedded_at IS NOT NULL`;
    expect((await marked())[0]!.n).toBe(0);
    expect(await noveltyOnce()).toBe(2);
    expect((await marked())[0]!.n).toBe(2);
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

  describe('posts of unwatched subreddits', () => {
    const COMMODITY = 'Wheat futures in Chicago fell sharply on Tuesday after a bumper harvest was reported in Canada.';
    // Posts set aside by the enqueue rule, in a sampled subreddit, published `hoursAgo` hours ago.
    async function unwatched(posts: { title: string; body: string; hoursAgo?: number }[]): Promise<number[]> {
      const [sub] = await sql<{ id: number }[]>`
        INSERT INTO reddit_subreddits (name, discovered_via, status, tier) VALUES (${`s${Math.random()}`}, 'test', 'sampled', 3) RETURNING id::int`;
      const ids: number[] = [];
      for (const [i, p] of posts.entries()) {
        const [post] = await sql<{ id: number }[]>`
          INSERT INTO reddit_posts (external_id, subreddit_id, title, body, permalink, content_hash, published_at)
          VALUES (${`u${Math.random()}`}, ${sub!.id}, ${p.title}, ${p.body}, 'https://reddit.com/x', ${`h${i}${Math.random()}`},
                  now() - make_interval(hours => ${p.hoursAgo ?? 0}))
          RETURNING id::int`;
        const [q] = await sql<{ id: number }[]>`
          INSERT INTO analyzable_items (kind, reddit_post_id, state, skip_reason) VALUES ('reddit_post', ${post!.id}, 'skipped', 'unwatched') RETURNING id::int`;
        ids.push(q!.id);
      }
      return ids;
    }
    const state = (id: number) =>
      sql<
        { state: string; skip_reason: string | null }[]
      >`SELECT state, skip_reason FROM analyzable_items WHERE id = ${id}`.then((r) => r[0]!);

    const saved = { ...NOVELTY.unwatched };
    beforeEach(() => {
      Object.assign(NOVELTY.unwatched, saved, { enabled: true });
    });
    afterEach(() => {
      Object.assign(NOVELTY.unwatched, saved);
    });

    it('does nothing about them while the switch is off', async () => {
      NOVELTY.unwatched.enabled = false;
      await unwatched([{ title: 'Tankers', body: TANKER }]);
      expect(await noveltyOnce()).toBe(0);
      expect(h.calls).toBe(0);
    });

    it('embeds the raw text, scores it against the kept items only, and never lets it be a neighbour', async () => {
      const [keptTanker] = await kept([{ title: 'Tanker fire', summary: TANKER }]);
      const [same, other] = await unwatched([
        { title: 'Tankers burn', body: TANKER_AGAIN, hoursAgo: 0 },
        { title: 'Wheat', body: COMMODITY, hoursAgo: 0 },
      ]);
      await noveltyOnce(); // the kept item first
      expect(await noveltyOnce()).toBe(2); // then the posts
      expect(h.texts.at(-1)![0]).toContain('Tankers burn. ');
      expect(h.texts.at(-1)![0]).toContain('Tankers burn near the Strait');

      const s = await scores();
      const mine = s.find((x) => x.item_id === same)!;
      expect(mine.nearest).toBe(keptTanker);
      expect(mine.similarity).toBeGreaterThan(0.8);
      expect(s.find((x) => x.item_id === other)!.similarity).toBeLessThan(0.3);

      // a later kept item does not take an unwatched post as its closest earlier one
      const [later] = await kept([{ title: 'Another', summary: TANKER_AGAIN, hoursAgo: -1 }]);
      await noveltyOnce();
      expect((await scores()).find((x) => x.item_id === later)!.nearest).toBe(keptTanker);
      expect((await vectors()).filter((v) => v.item_id === same || v.item_id === other)).toHaveLength(2);
    });

    it('hands on nothing without NOVELTY_PROMOTE_BELOW, and the most novel few under it when it is set', async () => {
      await kept([{ title: 'Tanker fire', summary: TANKER }]);
      const [near, far1, far2] = await unwatched([
        { title: 'Tankers burn', body: TANKER_AGAIN },
        { title: 'Wheat', body: COMMODITY },
        { title: 'Brazil', body: OTHER },
      ]);
      await noveltyOnce();
      await noveltyOnce();
      expect((await state(far1!)).state).toBe('skipped');

      await sql`DELETE FROM item_embeddings WHERE pool = 'unwatched'`; // again, with the setting
      await sql`DELETE FROM item_novelty WHERE item_id = ANY(${[near!, far1!, far2!]}::bigint[])`;
      NOVELTY.unwatched.promoteBelow = 0.5;
      NOVELTY.unwatched.promoteMaxPerBatch = 1;
      await noveltyOnce();

      const states = await Promise.all([near!, far1!, far2!].map(state));
      expect(states.map((x) => x.state).sort()).toEqual(['pending_1', 'skipped', 'skipped']);
      expect(states[0]!.state).toBe('skipped'); // the near one is not novel
      const promoted = [far1!, far2!][states.slice(1).findIndex((x) => x.state === 'pending_1')]!;
      expect((await state(promoted)).skip_reason).toBeNull();
      // its raw vector and score are gone, so that its summary is embedded once it is kept
      expect((await vectors()).map((v) => v.item_id)).not.toContain(promoted);
      expect((await scores()).map((x) => x.item_id)).not.toContain(promoted);
    });

    it('stops at the quota of the day', async () => {
      NOVELTY.unwatched.perDay = 2;
      await unwatched([
        { title: 'A', body: TANKER },
        { title: 'B', body: COMMODITY },
        { title: 'C', body: OTHER },
      ]);
      expect(await noveltyOnce()).toBe(2);
      expect(await noveltyOnce()).toBe(0);
    });
  });

  describe('first posts of 4chan threads', () => {
    const saved = { ...NOVELTY.chan };
    beforeEach(() => {
      Object.assign(NOVELTY.chan, saved, { enabled: true });
    });
    afterEach(() => {
      Object.assign(NOVELTY.chan, saved);
    });
    // A thread whose first post stage 1 already rejected, `hoursAgo` hours old.
    async function thread(subject: string, op: string, hoursAgo = 1, replies: string[] = []): Promise<number> {
      const t = await seedChanThread({
        subject,
        op,
        replies: replies.map((text) => ({ text })),
        publishedAgo: `${hoursAgo} hours`,
        queue: { op: 'rejected_1', replies: 'rejected_1' },
      });
      return t.opQueueId!;
    }
    const pools = () =>
      sql<{ item_id: number; pool: string }[]>`SELECT item_id::int, pool FROM item_embeddings ORDER BY item_id`;

    it('does nothing about them while the switch is off', async () => {
      NOVELTY.chan.enabled = false;
      await thread('Tankers', TANKER);
      expect(await noveltyOnce()).toBe(0);
    });

    it('embeds the openers whatever stage 1 made of them, but not the replies', async () => {
      const op = await thread('Tankers burn', TANKER, 5, ['Replying with a long enough sentence about the strait.']);
      expect(await noveltyOnce()).toBe(1);
      expect(await pools()).toEqual([{ item_id: op, pool: 'chan' }]);
      expect(h.texts.at(-1)![0]).toMatch(/^Tankers burn\. The tankers are burning/);
    });

    it('scores an opener against the kept items and against earlier openers, and is never a neighbour of a kept item', async () => {
      const [keptOne] = await kept([{ title: 'Wheat', summary: COMMODITY_CHAN, hoursAgo: 100 }]);
      const first = await thread('Tankers burn', TANKER, 30);
      const again = await thread('Tankers still burning', TANKER_AGAIN, 20);
      const novel = await thread('Brazil', OTHER, 10);
      expect(await noveltyOnce()).toBe(1); // the kept item
      expect(await noveltyOnce()).toBe(3); // then the openers
      const s = await scores();
      const get = (id: number) => s.find((x) => x.item_id === id)!;
      expect(get(first).nearest).toBe(keptOne); // only the kept item was there before it
      expect(get(again).nearest).toBe(first); // the earlier opener, not the kept item
      expect(get(again).similarity).toBeGreaterThan(0.8);
      expect(get(novel).similarity!).toBeLessThan(get(again).similarity! - 0.3);

      const [later] = await kept([{ title: 'Another', summary: TANKER_AGAIN, hoursAgo: -1 }]);
      await noveltyOnce();
      expect((await scores()).find((x) => x.item_id === later)!.nearest).not.toBe(first);
    });

    it('does not compare an opener with openers older than the comparison window', async () => {
      await thread('Old tankers', TANKER, 24 * (NOVELTY.chan.compareDays - 1) + 20);
      await sql`UPDATE chan_posts SET published_at = now() - interval '13 days' WHERE thread_subject = 'Old tankers'`;
      const recent = await thread('Tankers again', TANKER_AGAIN, 1);
      await sql`UPDATE chan_posts SET published_at = now() - interval '1 hour' WHERE thread_subject = 'Tankers again'`;
      NOVELTY.chan.compareDays = 5;
      await noveltyOnce();
      expect((await scores()).find((x) => x.item_id === recent)!.nearest).toBeNull();
    });
  });
});
