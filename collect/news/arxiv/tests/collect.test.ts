import { describe, expect, it } from 'vitest';
import { collectNewest, type Deps } from '../collect';
import type { ArxivItem } from '../fetch';

// A fake arXiv: `world` is the papers newest first, paged 100 at a time like the API; `stored` is the database.
const paper = (n: number): ArxivItem => ({
  id: `http://arxiv.org/abs/2610.${String(n).padStart(5, '0')}v1`,
  title: `Paper ${n}`,
  summary: 'An abstract.',
  published: '2026-10-13T12:00:00Z',
  authors: [{ name: ['A. Author'] }],
  cats: [{ $: { term: 'cs.AI' } }],
  primary: { $: { term: 'cs.AI' } },
});
const ids = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `2610.${String(from + i).padStart(5, '0')}`);

function setup(world: ArxivItem[], stored: string[]) {
  const db = new Set(stored);
  const log = { pages: [] as number[], pauses: 0 };
  const deps: Deps = {
    fetchPage: async (page) => {
      log.pages.push(page);
      return world.slice(page * 100, page * 100 + 100);
    },
    storedIds: async (want) => new Set(want.filter((id) => db.has(id))),
    save: async (rows) => {
      for (const r of rows) db.add(r.externalId);
      return rows.length;
    },
    pause: async () => {
      log.pauses++;
    },
    now: new Date('2026-10-14T01:00:00Z'),
  };
  return { deps, db, log };
}
const papers = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => paper(from + i));

describe('collectNewest', () => {
  it('stops at the first page when nothing is new, and asks for it once', async () => {
    const { deps, log } = setup(papers(0, 300), ids(0, 300));
    expect(await collectNewest(deps)).toEqual({ pages: 1, read: 100, added: 0, reachedStored: true });
    expect(log.pauses).toBe(0);
  });

  it('reads all of a daily batch bigger than 200 papers: 560 new on top of 300 stored', async () => {
    // The case that went wrong: the old collector read the newest 200 and left 360 behind.
    const { deps, db, log } = setup(papers(0, 860), ids(560, 860));
    const r = await collectNewest(deps);
    expect(r.added).toBe(560);
    expect(r.reachedStored).toBe(true);
    expect(db.size).toBe(860);
    // pages 0-4 are new, page 5 is 60 new and 40 stored (the edge of the batch: it goes on), page 6 is all stored: stop
    expect(log.pages).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(log.pauses).toBe(6);
  });

  it('goes on past a page that is half new and half stored', async () => {
    const { deps } = setup(papers(0, 400), ids(50, 400));
    const r = await collectNewest(deps);
    expect(r.added).toBe(50);
    expect(r.pages).toBe(2); // page 0 has 50 new, page 1 is all stored
  });

  it('stops at 15 pages when it never finds a stored paper (a first run, or an emptied database)', async () => {
    const { deps, log } = setup(papers(0, 3000), []);
    const r = await collectNewest(deps);
    expect(r).toEqual({ pages: 15, read: 1500, added: 1500, reachedStored: false });
    expect(log.pages).toHaveLength(15);
  });

  it('stops at a short page, the end of the results', async () => {
    const { deps } = setup(papers(0, 250), []);
    expect(await collectNewest(deps)).toEqual({ pages: 3, read: 250, added: 250, reachedStored: false });
  });

  it('keeps the pages it saved when a later page fails', async () => {
    const { deps, db } = setup(papers(0, 500), []);
    const fetchPage = deps.fetchPage;
    await expect(
      collectNewest({
        ...deps,
        fetchPage: async (p) => (p === 2 ? Promise.reject(new Error('arXiv API: HTTP 503')) : fetchPage(p)),
      }),
    ).rejects.toThrow('HTTP 503');
    expect(db.size).toBe(200);
  });

  it('is a second run with nothing to do after a first one that stored everything', async () => {
    const { deps } = setup(papers(0, 560), []);
    expect((await collectNewest(deps)).added).toBe(560);
    const again = await collectNewest(deps);
    expect(again).toMatchObject({ pages: 1, added: 0, reachedStored: true });
  });

  it('does not count entries it cannot read as stored papers', async () => {
    const unreadable: ArxivItem[] = Array.from({ length: 10 }, () => ({ title: 'No id' }));
    const { deps } = setup(unreadable, []);
    expect(await collectNewest(deps)).toEqual({ pages: 1, read: 10, added: 0, reachedStored: false });
  });
});
