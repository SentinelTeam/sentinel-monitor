// The blocks of a weekly on a real database (readClusters in api/weekly-digests/store.ts): a storyline's vector is the mean of its
// items' vectors, taken in SQL.
import { beforeEach, describe, expect, it } from 'vitest';
import { NOVELTY } from '../../../analyze/config';
import type { DailyItem } from '../../../analyze/steps/weekly';
import { client as sql } from '../../../store/db';
import { seedQueue } from '../../../test/analysis';
import { resetData } from '../../../test/db';
import { readClusters } from '../store';
import type { WeeklyDigest } from '../schemas';

// A vector of 512 numbers, as the literal pgvector reads: mostly along one of the first two axes.
const vec = (axis: number, tilt: number) => {
  const v = new Array<number>(512).fill(0);
  v[axis] = 1;
  v[2] = tilt;
  return `[${v.join(',')}]`;
};
const embed = (itemId: number, v: string, model: string = NOVELTY.model) => sql`
  INSERT INTO item_embeddings (item_id, model, embedding, english, published_at) VALUES (${itemId}, ${model}, ${v}::vector, true, now())`;

describe('weekly clusters', () => {
  beforeEach(resetData);

  it('puts the storylines whose items are alike in one block', async () => {
    // Eight storylines, each from one daily point; the last also has an item without a vector and one of another model.
    const ids = await seedQueue(10, 'ready');
    const items = new Map<string, DailyItem[]>();
    const item = (id: number): DailyItem => ({
      key: `7/${id}`,
      kind: 'news_article',
      source: 'rss:x',
      importance: 8,
      scopes: [],
    });
    for (let n = 0; n < 8; n++) {
      await embed(ids[n]!, vec(n % 2, 0.02 * n));
      items.set(`7/military.${n + 1}`, [item(ids[n]!)]);
    }
    await embed(ids[9]!, vec(0, 0), 'another-model');
    items.get('7/military.8')!.push(item(ids[8]!), item(ids[9]!));
    const report = {
      sections: [
        {
          desk: 'military',
          label: 'Military',
          storylines: Array.from({ length: 8 }, (_, n) => ({
            id: `military.${n + 1}`,
            severity: 9 - n,
            points: [{ digestId: 7, pointId: `military.${n + 1}` }],
          })),
        },
        // A desk of one storyline: no blocks, so it is left out.
        { desk: 'ai', label: 'AI', storylines: [{ id: 'ai.1', points: [{ digestId: 7, pointId: 'military.1' }] }] },
      ],
    } as unknown as WeeklyDigest['report'];

    const clusters = await readClusters(report, items);
    expect(Object.keys(clusters)).toEqual(['military']);
    expect(clusters.military!.map((b) => b.join(' ')).sort()).toEqual([
      'military.1 military.3 military.5 military.7',
      'military.2 military.4 military.6 military.8',
    ]);
  });

  it('gives no blocks when no item has a vector', async () => {
    const [a] = await seedQueue(1, 'ready');
    const report = {
      sections: [
        {
          desk: 'military',
          label: 'Military',
          storylines: [{ id: 'military.1', points: [{ digestId: 7, pointId: 'military.1' }] }],
        },
      ],
    } as unknown as WeeklyDigest['report'];
    const items = new Map([
      ['7/military.1', [{ key: `7/${a}`, kind: 'news_article', source: 'rss:x', importance: 8, scopes: [] }]],
    ]) as Map<string, DailyItem[]>;
    expect(await readClusters(report, items)).toEqual({});
  });
});
