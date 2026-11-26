// The map's queries (api/map/store.ts) on a real database: the levels, the period by publication date, the places and the filter by place.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { dbMap } from '../store';

let n = 0;
interface Seed {
  scopes?: string[];
  importance?: number;
  url?: string | null; // news: the outlet is its domain
  title?: string;
  hoursAgo?: number; // published
  enqueuedHoursAgo?: number; // when the analysis took it in (default: now)
  state?: string;
}
async function item(o: Seed = {}): Promise<number> {
  const i = n++;
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, url, body, published_at, collected_at, text_status)
    VALUES (${`m${i}`}, 'rss:test', ${o.title ?? `Title ${i}`}, ${o.url === undefined ? `https://site${i}.example/a${i}` : o.url}, 'Body', now() - make_interval(hours => ${o.hoursAgo ?? 1}), now(), 'kept')
    RETURNING id::int`;
  const [q] = await sql<{ id: number }[]>`
    INSERT INTO analyzable_items (kind, news_article_id, state, importance, summary, scopes, enqueued_at)
    VALUES ('news_article', ${a!.id}, ${o.state ?? 'ready'}, ${o.importance ?? 8}, ${`Summary ${i}`}, ${o.scopes ?? ['country:IRN']}, now() - make_interval(hours => ${o.enqueuedHoursAgo ?? 0}))
    RETURNING id::int`;
  return q!.id;
}
const place = (itemId: number, name: string, nameKey: string, kind: string, country: string, role = 'event') =>
  sql`INSERT INTO item_places (item_id, name, name_key, kind, country, role) VALUES (${itemId}, ${name}, ${nameKey}, ${kind}, ${country}, ${role})`;

describe('map: countries', () => {
  beforeEach(resetData);

  it('says the level of each country from its items, and the item that set it', async () => {
    for (let i = 0; i < 5; i++) await item({ importance: 9, title: i === 0 ? 'The top story' : undefined }); // five outlets rate 9: Critical
    await item({ scopes: ['country:GBR'], importance: 9 });
    await item({ scopes: ['country:FRA'], importance: 7 });
    await item({ scopes: ['country:ITA'], importance: 6 });
    const byCode = Object.fromEntries((await dbMap.countries(7)).map((c) => [c.code, c]));
    expect(byCode.IRN).toMatchObject({ level: 'critical', items: 5, sources: 5, maxImportance: 9 });
    expect(byCode.GBR).toMatchObject({ level: 'high', sources: 1 }); // one source is not enough
    expect(byCode.FRA?.level).toBe('medium');
    expect(byCode.ITA?.level).toBe('low');
    expect(byCode.IRN?.numeric).toBe('364');
    expect(byCode.IRN?.headline).toMatch(/^(The top story|Title \d+)$/);
  });

  it('counts one outlet once: five items of one domain are one source', async () => {
    for (let i = 0; i < 5; i++) await item({ importance: 9, url: `https://www.same.example/story-${i}` });
    expect((await dbMap.countries(7))[0]).toMatchObject({ level: 'high', sources: 1, items: 5 });
  });

  it('counts the sources of the recent days only: 9s from four days ago make High, not Critical', async () => {
    for (let i = 0; i < 5; i++) await item({ importance: 9, hoursAgo: 24 * 4 });
    expect((await dbMap.countries(7))[0]).toMatchObject({ level: 'high', sources: 0 });
    expect((await dbMap.countries(1))[0]).toBeUndefined(); // and nothing in a period of one day
  });

  it('dates items by publication, not by when the analysis took them in: a backfill is not this week', async () => {
    await item({ hoursAgo: 24 * 20, enqueuedHoursAgo: 1 });
    expect(await dbMap.countries(7)).toEqual([]);
    expect(await dbMap.countries(30)).toHaveLength(1);
  });

  it('counts only kept items, and gives an item of two countries to both', async () => {
    await item({ state: 'pending_2' });
    await item({ state: 'rejected_2' });
    await item({ scopes: ['country:IRN', 'country:ISR', 'ai'] });
    const countries = await dbMap.countries(7);
    expect(countries.map((c) => [c.code, c.items]).sort()).toEqual([
      ['IRN', 1],
      ['ISR', 1],
    ]);
  });
});

describe('map: the items of a country and their places', () => {
  beforeEach(resetData);

  it('lists the places the items say something happens at, with how many items, grouped by name and kind', async () => {
    const [a, b, c] = [await item({ importance: 9 }), await item({ importance: 7 }), await item({ importance: 8 })];
    await place(a, 'The Strait of Hormuz', 'strait of hormuz', 'water', '');
    await place(b, 'Strait of Hormuz', 'strait of hormuz', 'water', 'IRN');
    await place(a, 'Riyadh', 'riyadh', 'city', 'SAU', 'mention'); // a dateline: not counted
    await place(c, 'Bandar Abbas', 'bandar abbas', 'city', 'IRN');
    const places = await dbMap.places('IRN', 7, 30);
    expect(places).toEqual([
      {
        key: 'water:strait of hormuz',
        name: expect.stringMatching(/Strait of Hormuz/),
        kind: 'water',
        country: 'IRN',
        items: 2,
        maxImportance: 9,
      },
      { key: 'city:bandar abbas', name: 'Bandar Abbas', kind: 'city', country: 'IRN', items: 1, maxImportance: 8 },
    ]);
  });

  it('only counts items of the country, in the period, and kept', async () => {
    const other = await item({ scopes: ['country:FRA'] });
    const old = await item({ hoursAgo: 24 * 20, enqueuedHoursAgo: 1 });
    const pending = await item({ state: 'pending_2' });
    for (const id of [other, old, pending]) await place(id, 'Somewhere', 'somewhere', 'city', 'IRN');
    expect(await dbMap.places('IRN', 7, 30)).toEqual([]);
    expect((await dbMap.places('FRA', 7, 30)).map((p) => p.key)).toEqual(['city:somewhere']);
  });

  it('keeps one name of two kinds apart, orders by items, and cuts at the limit', async () => {
    const ids = [await item(), await item(), await item()];
    await place(ids[0]!, 'Gaza', 'gaza', 'city', 'PSE');
    await place(ids[1]!, 'Gaza', 'gaza', 'region', 'PSE');
    await place(ids[2]!, 'Gaza', 'gaza', 'region', 'PSE');
    expect((await dbMap.places('IRN', 7, 30)).map((p) => [p.key, p.items])).toEqual([
      ['region:gaza', 2],
      ['city:gaza', 1],
    ]);
    expect(await dbMap.places('IRN', 7, 1)).toHaveLength(1);
  });

  it('keeps only the items of a place when asked, and none for a place nobody names', async () => {
    const [a, b] = [await item({ importance: 9 }), await item({ importance: 8 })];
    await item({ importance: 7 }); // names nothing
    await place(a, 'Strait of Hormuz', 'strait of hormuz', 'water', '');
    await place(b, 'Strait of Hormuz', 'strait of hormuz', 'water', '', 'mention'); // only a mention: not "what happens there"
    expect((await dbMap.items('IRN', 7, 20)).length).toBe(3);
    expect((await dbMap.items('IRN', 7, 20, 'water:strait of hormuz')).map((i) => i.id)).toEqual([a]);
    expect(await dbMap.items('IRN', 7, 20, 'water:red sea')).toEqual([]);
  });
});
