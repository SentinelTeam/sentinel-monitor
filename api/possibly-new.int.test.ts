// The queries of "possibly new" (api/possibly-new.ts) on a real database: the rule that flags an item, the period, the filters, the closest
// earlier item and the feedback.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../store/db';
import { resetData } from '../test/db';
import { dbNovelty, POSSIBLY_NEW } from './possibly-new';

const ZERO = `[${new Array<number>(512).fill(0).join(',')}]`;
let n = 0;
interface Seed {
  similarity: number | null; // to the closest earlier item; null: nothing earlier
  nearest?: number; // its id
  importance?: number;
  daysAgo?: number; // published
  origin?: string;
  state?: string;
  title?: string;
  scored?: boolean; // false: no row in item_novelty
}
// A kept news item with a vector and a score.
async function item(o: Seed): Promise<number> {
  const i = n++;
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, url, body, published_at, collected_at, text_status)
    VALUES (${`p${i}`}, ${o.origin ?? 'rss:test'}, ${o.title ?? `Title ${i}`}, ${`https://site${i}.example/a${i}`}, 'Body', now() - make_interval(days => ${o.daysAgo ?? 1}), now(), 'kept')
    RETURNING id::int`;
  const [q] = await sql<{ id: number }[]>`
    INSERT INTO analyzable_items (kind, news_article_id, state, importance, summary, enqueued_at)
    VALUES ('news_article', ${a!.id}, ${o.state ?? 'ready'}, ${o.importance ?? 8}, ${`Summary ${i}`}, now())
    RETURNING id::int`;
  await sql`INSERT INTO item_embeddings (item_id, model, embedding, english, published_at)
            VALUES (${q!.id}, 'm', ${ZERO}::vector, true, now() - make_interval(days => ${o.daysAgo ?? 1}))`;
  if (o.scored !== false)
    await sql`INSERT INTO item_novelty (item_id, model, nearest_item_id, similarity) VALUES (${q!.id}, 'm', ${o.nearest ?? null}, ${o.similarity})`;
  return q!.id;
}
const ask = (over: Partial<Parameters<typeof dbNovelty.list>[0]> = {}) =>
  dbNovelty.list({ days: 7, limit: 50, email: 'a@example.org', ...over });

// 40 candidates with similarities 0.99 down to 0.60 (novelty 0.01 to 0.40): the top 3% of 40 is the two most novel.
async function forty(): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < 40; i++) ids.push(await item({ similarity: 0.99 - i * 0.01 }));
  return ids;
}

describe('possibly new: the rule', () => {
  beforeEach(resetData);

  it('flags the top share by novelty of the last 7 days, most novel first', async () => {
    const ids = await forty();
    const flagged = await ask();
    expect(flagged.map((f) => f.id)).toEqual([ids[39], ids[38]]);
    expect(flagged[0]!.similarity).toBeCloseTo(0.6, 5);
    expect(POSSIBLY_NEW.share).toBe(0.03);
  });

  it('leaves out items rated below the least, and items that are not kept, and items with nothing earlier', async () => {
    const ids = await forty();
    await item({ similarity: 0.1, importance: POSSIBLY_NEW.minImportance - 1 }); // very novel, rated too low
    await item({ similarity: 0.1, state: 'rejected_2' });
    await item({ similarity: 0.1, state: 'pending_2' });
    await item({ similarity: null }); // nothing earlier: it has no novelty to rank
    expect((await ask()).map((f) => f.id)).toEqual([ids[39], ids[38]]);
  });

  it('keeps the same items flagged whatever period is asked: the baseline is fixed, and a longer period reaches further back', async () => {
    const ids = await forty();
    const old = await item({ similarity: 0.05, daysAgo: 20 }); // very novel, but 20 days ago
    expect((await ask({ days: 7 })).map((f) => f.id)).toEqual([ids[39], ids[38]]);
    expect((await ask({ days: 30 })).map((f) => f.id)).toEqual([old, ids[39], ids[38]]);
    expect((await ask({ days: 2, limit: 1 })).map((f) => f.id)).toEqual([ids[39]]); // the limit cuts the list
  });

  it('flags nothing when there are no candidates', async () => {
    expect(await ask()).toEqual([]);
  });
});

describe('possibly new: what comes with an item', () => {
  beforeEach(resetData);

  it('has its card and the card of the closest earlier item', async () => {
    const earlier = await item({ similarity: 0.5, title: 'The first report', daysAgo: 3 });
    const ids = await forty();
    const novel = await item({ similarity: 0.2, nearest: earlier, title: 'Something new', origin: 'rss:bbc' });
    const [first] = await ask();
    expect(first).toMatchObject({
      id: novel,
      kind: 'news_article',
      source: 'rss:bbc',
      title: 'Something new',
      importance: 8,
      similarity: expect.closeTo(0.2, 5),
      useful: null,
      nearest: { id: earlier, title: 'The first report', source: 'rss:test' },
    });
    expect(first!.url).toMatch(/^https:\/\/site\d+\.example\//);
    expect(ids).toHaveLength(40);
  });

  it('has no nearest card when the earlier item was deleted', async () => {
    const earlier = await item({ similarity: 0.5 });
    await forty();
    const novel = await item({ similarity: 0.2, nearest: earlier });
    await sql`DELETE FROM analyzable_items WHERE id = ${earlier}`;
    expect((await ask())[0]).toMatchObject({ id: novel, nearest: null });
  });
});

describe('possibly new: filters', () => {
  beforeEach(resetData);

  it('keeps only the kinds and the source asked for', async () => {
    await forty();
    const bbc = await item({ similarity: 0.1, origin: 'rss:bbc' });
    expect((await ask({ source: 'bbc' })).map((f) => f.id)).toEqual([bbc]);
    expect((await ask({ source: 'nothing-like-this' })).map((f) => f.id)).toEqual([]);
    expect((await ask({ kinds: ['tweet'] })).map((f) => f.id)).toEqual([]);
    expect((await ask({ kinds: ['tweet', 'news_article'] })).map((f) => f.id)[0]).toBe(bbc);
  });

  it('takes the characters of LIKE as plain text', async () => {
    await forty();
    await item({ similarity: 0.1, origin: 'rss:100%_real' });
    expect(await ask({ source: '%' })).toHaveLength(1);
    expect(await ask({ source: '_' })).toHaveLength(1);
    expect(await ask({ source: 'zzz%' })).toHaveLength(0);
  });
});

describe('possibly new: feedback', () => {
  beforeEach(resetData);

  it('is returned with the item for the person who gave it, and not for another', async () => {
    await forty();
    const novel = await item({ similarity: 0.1 });
    expect(await dbNovelty.feedback(novel, 'a@example.org', true)).toBe(true);
    expect((await ask({ email: 'a@example.org' }))[0]).toMatchObject({ id: novel, useful: true });
    expect((await ask({ email: 'b@example.org' }))[0]).toMatchObject({ id: novel, useful: null });
  });

  it('is replaced by a second answer of the same person, and kept apart from another person', async () => {
    const novel = await item({ similarity: 0.1 });
    await dbNovelty.feedback(novel, 'a@example.org', true);
    await dbNovelty.feedback(novel, 'a@example.org', false);
    await dbNovelty.feedback(novel, 'b@example.org', true);
    const rows = await sql<
      { user_email: string; useful: boolean }[]
    >`SELECT user_email, useful FROM item_novelty_feedback ORDER BY user_email`;
    expect(rows).toEqual([
      { user_email: 'a@example.org', useful: false },
      { user_email: 'b@example.org', useful: true },
    ]);
  });

  it('says false for an item with no score, and stores nothing', async () => {
    const unscored = await item({ similarity: 0.1, scored: false });
    expect(await dbNovelty.feedback(unscored, 'a@example.org', true)).toBe(false);
    expect(await dbNovelty.feedback(999_999, 'a@example.org', true)).toBe(false);
    expect(await sql`SELECT 1 FROM item_novelty_feedback`).toHaveLength(0);
  });
});
