import { describe, expect, it } from 'vitest';
import type { CatalogResult, ThreadResult } from '../client';
import { liveCycle, type LiveDeps } from '../live';
import { toRows } from '../transform';
import type { CatalogThread, ChanPost } from '../types';

const NOW = new Date('2026-10-15T12:00:00Z');

// A fake 4chan: each board has live threads (number -> its posts); the catalog is derived from them, as 4chan does.
type Live = Record<string, Record<number, ChanPost[]>>;
const post = (no: number, resto: number): ChanPost => ({
  no,
  resto,
  time: 1_791_000_000 + (no % 100_000),
  com: `post ${no}`,
});
// a thread whose first post is `no` and whose replies are the given numbers
const thread = (no: number, ...replies: number[]): ChanPost[] => [post(no, 0), ...replies.map((r) => post(r, no))];

function fake4chan(live: Live, opts: { gone?: number[]; failing?: number[]; failingBoards?: string[] } = {}) {
  const requests: string[] = [];
  const state = { live, modified: 'm1' };
  const client: LiveDeps['client'] = {
    getCatalog: async (board, since): Promise<CatalogResult> => {
      requests.push(`catalog ${board}${since ? ` since ${since}` : ''}`);
      if (opts.failingBoards?.includes(board)) throw new Error('HTTP 503 after 3 tries');
      if (since === state.modified) return { notModified: true };
      const threads: CatalogThread[] = Object.entries(state.live[board] ?? {}).map(([no, posts]) => ({
        no: Number(no),
        replies: posts.length - 1,
        lastModified: Math.max(...posts.map((p) => p.time)),
        newestNo: Math.max(...posts.map((p) => p.no)),
        sticky: false,
      }));
      return { notModified: false, threads, lastModified: state.modified };
    },
    getThread: async (board, no): Promise<ThreadResult> => {
      requests.push(`thread ${board}/${no}`);
      if (opts.failing?.includes(no)) throw new Error('HTTP 503 after 3 tries');
      if (opts.gone?.includes(no)) return { gone: true };
      return { gone: false, posts: state.live[board]![no]! };
    },
  };
  return { client, requests, state };
}

// A fake database of posts: the number of the newest post of each thread, and every row saved.
function fakeStore() {
  const rows = new Map<string, { board: string; threadNo: number; postNo: number }>();
  const saves: number[] = []; // how many rows each savePosts call got
  const store: LiveDeps['store'] = {
    newestPostNos: async (board, nos) => {
      const out = new Map<number, number>();
      for (const r of rows.values())
        if (r.board === board && nos.includes(r.threadNo))
          out.set(r.threadNo, Math.max(out.get(r.threadNo) ?? 0, r.postNo));
      return out;
    },
    savePosts: async (list) => {
      saves.push(list.length);
      let added = 0;
      for (const r of list) {
        if (rows.has(r.externalId)) continue;
        rows.set(r.externalId, { board: r.board, threadNo: r.threadNo, postNo: r.postNo });
        added++;
      }
      return { posts: added };
    },
  };
  return { store, rows, saves };
}

function cycle(
  fc: ReturnType<typeof fake4chan>,
  db: ReturnType<typeof fakeStore>,
  extra: Partial<LiveDeps> = {},
  lastModified = new Map<string, string | null>(),
) {
  const lines: string[] = [];
  const summary = liveCycle({
    client: fc.client,
    store: db.store,
    now: () => NOW,
    lastModified,
    log: (l) => lines.push(l),
    boards: Object.keys(fc.state.live),
    ...extra,
  });
  return { summary, lines, lastModified };
}

describe('liveCycle', () => {
  it('reads every live thread it has nothing of, and stores all their posts', async () => {
    const fc = fake4chan({ g: { 100: thread(100, 101, 102), 200: thread(200) } });
    const db = fakeStore();
    const s = await cycle(fc, db).summary;
    expect(s).toMatchObject({ threads: 2, fetched: 2, posts: 4, gone: 0, errors: 0 });
    expect([...db.rows.keys()].sort()).toEqual(['g/100', 'g/101', 'g/102', 'g/200']);
  });

  it('reads nothing the next time when nothing has changed, even though it forgot the Last-Modified (a restart)', async () => {
    const fc = fake4chan({ g: { 100: thread(100, 101, 102) } });
    const db = fakeStore();
    await cycle(fc, db).summary;
    fc.requests.length = 0;
    const s = await cycle(fc, db, {}, new Map()).summary; // a "restarted" process: no memory of the last catalog
    expect(s).toMatchObject({ fetched: 0, posts: 0 });
    expect(fc.requests).toEqual(['catalog g']);
  });

  it('reads a thread again when it has a new post, and saves only the posts it did not have', async () => {
    const fc = fake4chan({ g: { 100: thread(100, 101, 102) } });
    const db = fakeStore();
    await cycle(fc, db).summary;
    fc.state.live.g![100] = thread(100, 101, 102, 103, 104);
    fc.state.modified = 'm2';
    const s = await cycle(fc, db).summary;
    expect(s).toMatchObject({ fetched: 1, posts: 2 });
    expect(db.saves).toEqual([3, 2]); // the second call got two rows, not five
  });

  it('is not fooled by a post that was deleted: it still sees the new one', async () => {
    const fc = fake4chan({ g: { 100: thread(100, 101, 102, 103) } });
    const db = fakeStore();
    await cycle(fc, db).summary; // stored up to 103
    fc.state.live.g![100] = thread(100, 101, 103); // 102 deleted: the catalog still ends at 103, nothing new
    fc.state.modified = 'm2';
    expect((await cycle(fc, db).summary).fetched).toBe(0);
    fc.state.live.g![100] = thread(100, 101, 103, 110); // a new reply, while there are fewer replies than before in all
    fc.state.modified = 'm3';
    const s = await cycle(fc, db).summary;
    expect(s).toMatchObject({ fetched: 1, posts: 1 });
    expect(db.rows.has('g/110')).toBe(true);
  });

  it('takes a 304 for a board and goes on to the others', async () => {
    const fc = fake4chan({ g: { 100: thread(100) }, biz: { 500: thread(500) } });
    const db = fakeStore();
    const lm = new Map<string, string | null>();
    await cycle(fc, db, {}, lm).summary;
    expect(lm.get('g')).toBe('m1');
    fc.requests.length = 0;
    const s = await cycle(fc, db, {}, lm).summary;
    expect(fc.requests).toEqual(['catalog g since m1', 'catalog biz since m1']);
    expect(s).toMatchObject({ unchangedBoards: 2, fetched: 0 });
  });

  it('reads at most the cap in a cycle, the most recently active first, and the rest in the next one', async () => {
    const fc = fake4chan({ g: { 100: thread(100), 200: thread(200, 250), 300: thread(300, 399) } });
    const db = fakeStore();
    const lm = new Map<string, string | null>();
    const s = await cycle(fc, db, { maxFetchesPerCycle: 2 }, lm).summary;
    expect(s).toMatchObject({ fetched: 2, deferred: 1 });
    expect(fc.requests.filter((r) => r.startsWith('thread'))).toEqual(['thread g/300', 'thread g/200']); // newest activity first
    expect(lm.has('g')).toBe(false); // so the next cycle reads the catalog again, and not a 304
    const next = await cycle(fc, db, { maxFetchesPerCycle: 2 }, lm).summary;
    expect(next).toMatchObject({ fetched: 1, deferred: 0 });
    expect(db.rows.has('g/100')).toBe(true);
  });

  it('counts a thread that is a 404 when asked as gone, and stores nothing of it', async () => {
    const fc = fake4chan({ g: { 100: thread(100, 101), 200: thread(200, 201) } }, { gone: [200] });
    const db = fakeStore();
    const s = await cycle(fc, db).summary;
    expect(s).toMatchObject({ fetched: 1, gone: 1 });
    expect([...db.rows.keys()].some((k) => k.startsWith('g/20'))).toBe(false);
  });

  it('skips a thread that fails and tries it again in the next cycle', async () => {
    const live: Live = { g: { 100: thread(100, 101), 200: thread(200, 201) } };
    const failing = fake4chan(live, { failing: [100] });
    const db = fakeStore();
    const lm = new Map<string, string | null>();
    const s = await cycle(failing, db, {}, lm).summary;
    expect(s).toMatchObject({ errors: 1, fetched: 1 });
    expect(lm.has('g')).toBe(false);
    const healthy = fake4chan(live);
    const next = await cycle(healthy, db, {}, lm).summary;
    expect(next).toMatchObject({ errors: 0, fetched: 1 });
    expect(db.rows.has('g/101')).toBe(true);
  });

  it('drops a board for the cycle after five failures in a row, and still does the other boards', async () => {
    const g = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [n * 10, thread(n * 10, n * 10 + 1)]));
    const fc = fake4chan({ g, biz: { 900: thread(900, 901) } }, { failing: Object.keys(g).map(Number) });
    const s = await cycle(fc, fakeStore()).summary;
    expect(s.failedBoards).toEqual(['g']);
    expect(fc.requests.filter((r) => r.startsWith('thread g/'))).toHaveLength(5);
    expect(s.fetched).toBe(1);
  });

  it('carries on with the other boards when one catalog fails', async () => {
    const fc = fake4chan({ g: { 100: thread(100) }, biz: { 500: thread(500) } }, { failingBoards: ['g'] });
    const db = fakeStore();
    const s = await cycle(fc, db).summary;
    expect(s.failedBoards).toEqual(['g']);
    expect(db.rows.has('biz/500')).toBe(true);
  });

  it('stops before the next thread when asked to, with what it read saved, and forgets the 304 so that nothing is skipped', async () => {
    const fc = fake4chan({ g: { 100: thread(100, 101), 200: thread(200, 201), 300: thread(300, 301) } });
    const db = fakeStore();
    const lm = new Map<string, string | null>();
    let stopAfter = 1;
    const s = await cycle(
      fc,
      db,
      { shouldStop: () => fc.requests.filter((r) => r.startsWith('thread')).length >= stopAfter },
      lm,
    ).summary;
    expect(s.fetched).toBe(1);
    expect(fc.requests.filter((r) => r.startsWith('thread'))).toHaveLength(1);
    expect(lm.has('g')).toBe(false);
    stopAfter = 99;
    expect((await cycle(fc, db, { shouldStop: () => false }, lm).summary).fetched).toBe(2); // the next start reads the rest
  });

  it('does nothing at all when it is told to stop before it starts', async () => {
    const fc = fake4chan({ g: { 100: thread(100) } });
    const s = await cycle(fc, fakeStore(), { shouldStop: () => true }).summary;
    expect(fc.requests).toEqual([]);
    expect(s.fetched).toBe(0);
  });

  it('stores rows that have the post number, and no author', async () => {
    const fc = fake4chan({ g: { 100: thread(100, 101) } });
    const saved: unknown[] = [];
    const db = fakeStore();
    const original = db.store.savePosts;
    db.store.savePosts = async (rows) => (saved.push(...rows), original(rows));
    await cycle(fc, db).summary;
    expect(saved).toHaveLength(2);
    expect(saved).toEqual(toRows('g', thread(100, 101), NOW));
  });
});
