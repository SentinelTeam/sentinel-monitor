// The queries of "possibly new" (api/possibly-new/store.ts) on a real database: the rule that flags an item, the period, the filters and the closest
// earlier item.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { CHAN_NEW, dbNovelty, POSSIBLY_NEW } from '../store';
import { seedChanThread } from '../../../test/analysis';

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
  dbNovelty.list({ days: 7, limit: 50, ...over });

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

describe('possibly new on 4chan', () => {
  beforeEach(resetData);

  // A thread opener with a 'chan' vector and a score; `similarity` null: nothing earlier. Returns its queue id.
  async function opener(o: {
    similarity: number | null;
    nearest?: number;
    subject?: string;
    board?: string;
    daysAgo?: number;
    pool?: string;
  }) {
    const t = await seedChanThread({
      board: o.board ?? 'g',
      subject: o.subject ?? `Subject ${n++}`,
      op: 'The first post, as written.',
      publishedAgo: `${(o.daysAgo ?? 1) * 24} hours`,
      queue: { op: 'rejected_1', replies: 'rejected_1' },
    });
    const id = t.opQueueId!;
    await sql`INSERT INTO item_embeddings (item_id, model, embedding, english, published_at, pool)
              VALUES (${id}, 'm', ${ZERO}::vector, true, now() - make_interval(days => ${o.daysAgo ?? 1}), ${o.pool ?? 'chan'})`;
    await sql`INSERT INTO item_novelty (item_id, model, nearest_item_id, similarity) VALUES (${id}, 'm', ${o.nearest ?? null}, ${o.similarity})`;
    return id;
  }

  it('flags the top share of the baseline by novelty, unrated, most novel first, with the closest earlier thing', async () => {
    const kept = await item({ similarity: 0.5, title: 'A kept item' });
    // 100 openers, similarity 0.99 down to 0.00: the top 1% is the two most novel (the cut is a value of the list, as for the other list)
    const ids: number[] = [];
    for (let i = 0; i < 100; i++)
      ids.push(await opener({ similarity: 0.99 - i * 0.0099, nearest: i === 99 ? kept : undefined }));
    const found = await dbNovelty.listChan({ days: 7, limit: 50 });
    expect(CHAN_NEW.share).toBe(0.01);
    expect(found.map((f) => f.id)).toEqual([ids[99], ids[98]]);
    expect(found[0]).toMatchObject({ board: 'g', text: 'The first post, as written.' });
    expect(found[0]!.nearest).toMatchObject({
      source: 'rss:test',
      title: 'A kept item',
      text: expect.stringContaining('Summary'),
    });
  });

  it('looks only at the chan vectors, filters by board, and leaves out what has nothing earlier to compare with', async () => {
    await item({ similarity: 0.1 }); // a kept item, however novel, is not on this list
    await opener({ similarity: null });
    const a = await opener({ similarity: 0.2, board: 'biz' });
    await opener({ similarity: 0.2, board: 'g', pool: 'unwatched' });
    expect((await dbNovelty.listChan({ days: 7, limit: 50 })).map((f) => f.id)).toEqual([a]);
    expect(await dbNovelty.listChan({ days: 7, board: 'g', limit: 50 })).toEqual([]);
    expect((await dbNovelty.listChan({ days: 7, board: 'BIZ', limit: 50 })).map((f) => f.id)).toEqual([a]);
  });
});
