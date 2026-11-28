// The weekly store on a real database (api/weekly-digests/store.ts): what it answers, and that a built answer is remembered until the
// weekly is made again.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { insertWeekly } from '../../../store/weekly-topic';
import { resetData } from '../../../test/db';
import { WeeklyDigest, WeeklyDigestList, WeeklySourceItems } from '../schemas';
import { dbWeeklyDigests } from '../store';

const run = async (): Promise<number> =>
  (
    await sql<{ id: number }[]>`
      INSERT INTO runs (pipeline, window_start, window_end, status) VALUES ('report', now(), now(), 'done') RETURNING id::int`
  )[0]!.id;

// A daily digest with one point ("military.1") and one item behind it.
async function daily(date: string, headline = `Point of ${date}`): Promise<number> {
  const content = {
    version: 1,
    date,
    window: { start: `${date}T00:00:00.000Z`, end: `${date}T06:00:00.000Z` },
    generatedAt: `${date}T07:00:00.000Z`,
    summary: 'd',
    top: [],
    sections: [
      { desk: 'military', label: 'Military', points: [{ id: 'military.1', headline, text: 'T', items: ['1'] }] },
    ],
    items: {
      '1': {
        kind: 'news_article',
        source: 'rss:x',
        title: 'Title',
        url: 'https://x.example/a',
        publishedAt: `${date}T01:00:00.000Z`,
        summary: 's',
        importance: 8,
        scopes: ['country:IRN'],
      },
    },
    counts: { items: 1, points: 1, sections: 1 },
  };
  const [d] = await sql<{ id: number }[]>`
    INSERT INTO digests (date, run_id, content) VALUES (${date}::date, ${await run()}, ${JSON.stringify(content)}::jsonb) RETURNING id::int`;
  return d!.id;
}

// A weekly with one storyline built from the point of each daily digest given.
async function weekly(
  weekEnd: string,
  days: { date: string; digestId: number }[],
  headline = 'A storyline',
  topic?: string,
) {
  const content = {
    version: 1,
    ...(topic ? { topic } : {}),
    weekEnd,
    days,
    generatedAt: `${weekEnd}T23:30:00.000Z`,
    summary: `The week ending ${weekEnd}.`,
    top: ['military.1'],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        storylines: [
          {
            id: 'military.1',
            headline,
            text: 'What happened.',
            severity: 8,
            regions: ['Iran'],
            sources: { news: days.length, tweets: 0, reddit: 0, chan: 0, forums: 0, names: ['rss:x'] },
            dates: days.map((d) => d.date),
            points: days.map((d) => ({ digestId: d.digestId, pointId: 'military.1' })),
          },
        ],
      },
    ],
    counts: { days: days.length, points: days.length, storylines: 1, sections: 1 },
  };
  return insertWeekly(sql, { weekEnd, topic, runId: await run(), content });
}

describe('weekly digests store', () => {
  beforeEach(resetData);

  it('gives a weekly with the daily points its storylines refer to, in the contract', async () => {
    const a = await daily('2026-11-25');
    const b = await daily('2026-11-26');
    const id = await weekly('2026-11-27', [
      { date: '2026-11-25', digestId: a },
      { date: '2026-11-26', digestId: b },
    ]);
    const w = WeeklyDigest.parse(await dbWeeklyDigests.get('2026-11-27'));
    expect(w).toMatchObject({ id, weekEnd: '2026-11-27' });
    expect(Object.keys(w.points).sort()).toEqual([`${a}/military.1`, `${b}/military.1`].sort());
    expect(w.points[`${a}/military.1`]).toMatchObject({
      date: '2026-11-25',
      headline: 'Point of 2026-11-25',
      sources: { news: 1 },
      items: [{ key: `${a}/1`, source: 'rss:x', title: 'Title', importance: 8 }],
    });
    expect((await dbWeeklyDigests.get('latest'))?.id).toBe(id);
    expect(await dbWeeklyDigests.get('2026-11-20')).toBeNull();
  });

  it('remembers a built weekly: the daily reports are not read again', async () => {
    const a = await daily('2026-11-26', 'As first read');
    await weekly('2026-11-27', [{ date: '2026-11-26', digestId: a }]);
    const first = await dbWeeklyDigests.get('2026-11-27');
    // Nothing changes a stored report in real use; done here only to see whether the second answer comes from the database.
    await sql`UPDATE digests SET content = jsonb_set(content, '{sections,0,points,0,headline}', '"Changed behind its back"') WHERE id = ${a}`;
    const second = await dbWeeklyDigests.get('2026-11-27');
    expect(second?.points[`${a}/military.1`]?.headline).toBe('As first read');
    expect(second).toBe(first);
  });

  it('gives a weekly made again, not the remembered one', async () => {
    const a = await daily('2026-11-26');
    const days = [{ date: '2026-11-26', digestId: a }];
    const old = await weekly('2026-11-27', days, 'First version');
    expect((await dbWeeklyDigests.get('2026-11-27'))?.id).toBe(old);
    const again = await weekly('2026-11-27', days, 'Made again');
    const now = await dbWeeklyDigests.get('2026-11-27');
    expect(now?.id).toBe(again);
    expect(now?.report.sections[0]!.storylines[0]!.headline).toBe('Made again');
    expect((await dbWeeklyDigests.get('latest'))?.id).toBe(again);
  });

  it('keeps the general weekly and a topic weekly of the same week apart', async () => {
    const a = await daily('2026-11-26');
    const days = [{ date: '2026-11-26', digestId: a }];
    const general = await weekly('2026-11-27', days, 'General');
    const ai = await weekly('2026-11-27', days, 'About AI', 'ai');
    expect((await dbWeeklyDigests.get('2026-11-27'))?.id).toBe(general);
    expect((await dbWeeklyDigests.get('2026-11-27', 'ai'))?.id).toBe(ai);
    expect((await dbWeeklyDigests.get('latest', 'ai'))?.report.sections[0]!.storylines[0]!.headline).toBe('About AI');
  });

  it('lists the weeks newest first with their counts, and a new weekly shows up in the list', async () => {
    const a = await daily('2026-11-19');
    await weekly('2026-11-20', [{ date: '2026-11-19', digestId: a }]);
    const one = WeeklyDigestList.parse({ digests: await dbWeeklyDigests.list() }).digests;
    expect(one).toMatchObject([
      { weekEnd: '2026-11-20', days: 1, points: 1, storylines: 1, sections: 1, summary: 'The week ending 2026-11-20.' },
    ]);
    const b = await daily('2026-11-26');
    const newer = await weekly('2026-11-27', [{ date: '2026-11-26', digestId: b }]);
    const two = await dbWeeklyDigests.list();
    expect(two.map((d) => [d.id, d.weekEnd])).toEqual([
      [newer, '2026-11-27'],
      [expect.any(Number), '2026-11-20'],
    ]);
    expect(await dbWeeklyDigests.list('ai')).toEqual([]);
  });

  it('gives the items of one source with what the daily report knows of them and their storyline', async () => {
    const a = await daily('2026-11-25');
    const b = await daily('2026-11-26');
    await weekly('2026-11-27', [
      { date: '2026-11-25', digestId: a },
      { date: '2026-11-26', digestId: b },
    ]);
    const got = WeeklySourceItems.parse(await dbWeeklyDigests.items('2026-11-27', 'rss:x'));
    expect(got).toMatchObject({ weekEnd: '2026-11-27', source: 'rss:x', scopeLabels: { 'country:IRN': 'Iran' } });
    expect(got.items.map((i) => i.key)).toEqual([`${b}/1`, `${a}/1`]); // the same importance: the newest first
    expect(got.items[0]).toMatchObject({
      title: 'Title',
      summary: 's',
      scopes: ['country:IRN'],
      storyline: { id: 'military.1', headline: 'A storyline', desk: 'Military' },
    });
    expect((await dbWeeklyDigests.items('2026-11-27', 'X'))?.items).toEqual([]); // a source the week does not have
    expect(await dbWeeklyDigests.items('2026-11-20', 'rss:x')).toBeNull(); // no such week
  });
});
