// The places worker's slice, on a real database and the fake model.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { seedQueue } from '../../test/analysis';
import { resetData } from '../../test/db';
import { calls, fake, last, resetFake } from '../../test/fake-llm';
import { PLACES } from '../config';
import { LlmError } from '../lib/llm-error';
import { placesOnce } from '../steps/places';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const hormuz = { name: 'The Strait of Hormuz', kind: 'water', country: '', role: 'event' };
const riyadh = { name: 'Riyadh', kind: 'city', country: 'SAU', role: 'mention' };

// n kept items, each with a summary the fake can recognise.
async function kept(
  n: number,
  summary = (i: number) => `Summary ${i}: tankers burn near Hormuz.`,
  state = 'ready',
): Promise<number[]> {
  const ids = await seedQueue(n, state);
  for (const [i, id] of ids.entries())
    await sql`UPDATE analyzable_items SET summary = ${summary(i)}, importance = 8 WHERE id = ${id}`;
  return ids;
}
const places = async () =>
  sql<
    { item_id: number; name: string; name_key: string; kind: string; country: string; role: string }[]
  >`SELECT item_id::int, name, name_key, kind, country, role FROM item_places ORDER BY item_id, name_key`;
const marks = async () =>
  sql<
    { id: number; places_at: Date | null; places_prompt: string | null; places_attempts: number }[]
  >`SELECT id::int, places_at, places_prompt, places_attempts FROM analyzable_items ORDER BY id`;

describe('places', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('stores the places the model names and marks the items done, with the prompt', async () => {
    const [a, b] = await kept(2);
    fake.places = (text) => (text.includes('Summary 0') ? [hormuz, riyadh] : []);
    expect(await placesOnce()).toBe(2);
    expect(await places()).toEqual([
      { item_id: a, name: 'Riyadh', name_key: 'riyadh', kind: 'city', country: 'SAU', role: 'mention' },
      {
        item_id: a,
        name: 'The Strait of Hormuz',
        name_key: 'strait of hormuz',
        kind: 'water',
        country: '',
        role: 'event',
      },
    ]);
    const m = await marks();
    expect(m.map((r) => [r.id, r.places_at !== null, r.places_prompt])).toEqual([
      [a, true, 'places.v1'],
      [b, true, 'places.v1'],
    ]); // b has no places and is marked too
  });

  it('reads nothing the second time: what is marked is not read again', async () => {
    await kept(3);
    expect(await placesOnce()).toBe(3);
    const before = calls.item_places;
    expect(await placesOnce()).toBe(0);
    expect(calls.item_places).toBe(before);
  });

  it('shows the model the title and the summary, by id, in batches of the configured size', async () => {
    await kept(PLACES.batch + 3);
    await placesOnce();
    expect(calls.item_places).toBe(2); // 13 items: a batch of 10 and a batch of 3
    expect(last.user).toMatch(/^id \d+ \(news_article\): PLA vessels reported near Kinmen \d+ — Summary \d+/);
  });

  it('only reads kept items: not those still in the queue or rejected, and not one with no summary', async () => {
    await kept(1);
    await kept(1, (i) => `x ${i}`, 'pending_2');
    await kept(1, (i) => `x ${i}`, 'rejected_2');
    const [bare] = await seedQueue(1, 'ready'); // kept but no summary: nothing to read
    expect(await placesOnce()).toBe(1);
    expect((await marks()).filter((r) => r.places_at !== null)).toHaveLength(1);
    expect((await marks()).find((r) => r.id === bare)!.places_at).toBeNull();
  });

  it('leaves alone items that entered the analysis before the lookback', async () => {
    const [old] = await kept(1);
    await sql`UPDATE analyzable_items SET enqueued_at = now() - make_interval(days => ${PLACES.lookbackDays + 1}) WHERE id = ${old!}`;
    expect(await placesOnce()).toBe(0);
  });

  it('does newest first', async () => {
    const ids = await kept(PLACES.batch * 7); // more than a slice (10 items x 6 calls)
    await placesOnce();
    const done = (await marks()).filter((r) => r.places_at !== null).map((r) => r.id);
    expect(done).toHaveLength(PLACES.batch * 6);
    expect(done).toEqual(ids.slice(PLACES.batch));
  });

  it('an item the model skips counts an attempt and is left unmarked; the others are saved', async () => {
    const [a, b] = await kept(2);
    fake.skipPlaces = [b!];
    expect(await placesOnce()).toBe(1);
    const m = await marks();
    expect(m.find((r) => r.id === a)!.places_at).not.toBeNull();
    expect(m.find((r) => r.id === b)).toMatchObject({ places_at: null, places_attempts: 1 });
  });

  it('gives an item up after the configured attempts', async () => {
    const [a] = await kept(1);
    fake.skipPlaces = [a!];
    for (let i = 0; i < PLACES.maxAttempts; i++) await placesOnce();
    expect((await marks())[0]).toMatchObject({ places_at: null, places_attempts: PLACES.maxAttempts });
    const before = calls.item_places;
    expect(await placesOnce()).toBe(0); // not read again
    expect(calls.item_places).toBe(before);
  });

  it('a bad answer counts an attempt for the batch', async () => {
    await kept(2);
    fake.failures = [new LlmError('not the schema', 'answer')];
    await placesOnce();
    expect((await marks()).map((r) => r.places_attempts)).toEqual([1, 1]);
  });

  it('a provider failure is thrown, counts nothing, and what the other calls did is saved', async () => {
    await kept(PLACES.batch + 2); // two calls
    fake.failures = [new LlmError('OpenRouter 503', 'provider')];
    await expect(placesOnce()).rejects.toThrow('503');
    const m = await marks();
    expect(m.every((r) => r.places_attempts === 0)).toBe(true);
    expect(m.filter((r) => r.places_at !== null).length).toBeGreaterThan(0); // the call that worked was saved
    expect(m.filter((r) => r.places_at === null).length).toBeGreaterThan(0); // and the one that failed will be tried again
  });

  it('cleans the answer: one place named twice is one, a country the world has not becomes empty', async () => {
    await kept(1);
    fake.places = () => [
      hormuz,
      { ...hormuz, name: 'Strait of Hormuz', role: 'mention' },
      { name: 'Somewhere', kind: 'city', country: 'ZZZ', role: 'event' },
    ];
    await placesOnce();
    expect((await places()).map((p) => [p.name_key, p.country])).toEqual([
      ['somewhere', ''],
      ['strait of hormuz', ''],
    ]);
  });

  it('writing the same item twice changes nothing (two workers racing)', async () => {
    const [a] = await kept(1);
    fake.places = () => [hormuz];
    await placesOnce();
    await sql`UPDATE analyzable_items SET places_at = NULL WHERE id = ${a!}`; // as if a second worker read it before the first marked it
    await placesOnce();
    expect(await places()).toHaveLength(1);
  });

  it('is stopped by the daily budget, and records its spend under its own stage', async () => {
    await kept(1);
    expect(await placesOnce(0)).toBe(0); // a cap of nothing
    expect(calls.item_places).toBeUndefined();
    await placesOnce(10);
    expect(await sql`SELECT stage, count(*)::int AS n FROM llm_spend GROUP BY stage`).toEqual([
      { stage: 'places', n: 1 },
    ]);
  });

  it('deleting an item takes its places with it', async () => {
    const [a] = await kept(1);
    fake.places = () => [hormuz];
    await placesOnce();
    await sql`DELETE FROM analyzable_items WHERE id = ${a!}`;
    expect(await places()).toEqual([]);
  });
});
