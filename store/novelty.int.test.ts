// The database rules of the novelty tables (migration 0015, docs/designs/new-kind.md).
import { beforeEach, describe, expect, it } from 'vitest';
import { seedQueue } from '../test/analysis';
import { resetData } from '../test/db';
import { client as sql } from './db';

// A vector of 512 numbers with `x` first and 0 after, as the literal pgvector reads.
const vec = (x: number, y = 0) => `[${[x, y, ...new Array<number>(510).fill(0)].join(',')}]`;

async function embed(itemId: number, v: string, over: { model?: string; english?: boolean } = {}) {
  await sql`
    INSERT INTO item_embeddings (item_id, model, embedding, english, published_at)
    VALUES (${itemId}, ${over.model ?? 'm1'}, ${v}::vector, ${over.english ?? true}, now())`;
}

describe('novelty tables', () => {
  beforeEach(resetData);

  it('keeps one vector per item and model, and a second model beside the first', async () => {
    const [a] = await seedQueue(1, 'ready');
    await embed(a!, vec(1));
    await expect(embed(a!, vec(1))).rejects.toThrow(/item_embeddings_item_id_model_pk/);
    await embed(a!, vec(1), { model: 'm2' });
  });

  it('finds the closest earlier English vector by cosine distance', async () => {
    const [a, b, c, d] = await seedQueue(4, 'ready');
    await embed(a!, vec(1, 0));
    await embed(b!, vec(1, 1));
    await embed(c!, vec(0, 1), { english: false });
    await embed(d!, vec(1, 0.1));
    const [row] = await sql<{ item_id: number; similarity: number }[]>`
      SELECT item_id::int, 1 - (embedding <=> ${vec(1, 0.05)}::vector) AS similarity
      FROM item_embeddings WHERE model = 'm1' AND english AND item_id <> ${d!}
      ORDER BY embedding <=> ${vec(1, 0.05)}::vector LIMIT 1`;
    expect(row?.item_id).toBe(a);
    expect(row!.similarity).toBeGreaterThan(0.99);
  });

  it('item_novelty: a similarity is between -1 and 1, and the nearest item may be empty', async () => {
    const [a, b] = await seedQueue(2, 'ready');
    await expect(
      sql`INSERT INTO item_novelty (item_id, model, nearest_item_id, similarity) VALUES (${a!}, 'm1', ${b!}, 1.5)`,
    ).rejects.toThrow(/item_novelty_similarity_range/);
    await sql`INSERT INTO item_novelty (item_id, model) VALUES (${a!}, 'm1')`;
  });

  it('deleting an item deletes its vector and its novelty, and the nearest pointers to it become empty', async () => {
    const [a, b] = await seedQueue(2, 'ready');
    await embed(a!, vec(1));
    await sql`INSERT INTO item_novelty (item_id, model, nearest_item_id, similarity) VALUES (${b!}, 'm1', ${a!}, 0.5)`;
    await sql`DELETE FROM analyzable_items WHERE id = ${a!}`;
    const [e] = await sql`SELECT count(*)::int AS n FROM item_embeddings`;
    const [n] = await sql<{ nearest: number | null }[]>`SELECT nearest_item_id::int AS nearest FROM item_novelty`;
    expect(e?.n).toBe(0);
    expect(n?.nearest).toBeNull();
  });

  it('feedback is one answer per person (by email) and item, and another person may answer', async () => {
    const [a] = await seedQueue(1, 'ready');
    const say = (email: string, useful: boolean) =>
      sql`INSERT INTO item_novelty_feedback (item_id, user_email, useful) VALUES (${a!}, ${email}, ${useful})`;
    await say('u@example.org', true);
    await expect(say('u@example.org', false)).rejects.toThrow(/item_novelty_feedback_key/);
    await say('v@example.org', false);
  });
});
