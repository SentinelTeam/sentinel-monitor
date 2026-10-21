import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ArchiveResult, ThreadResult } from '../client';
import { archivePass, type Deps } from '../collect';
import { parseThread } from '../transform';
import type { ChanPostInsert } from '../transform';

// A fake database: the ledger and the posts, in memory.
function fakeStore() {
  const ledger = new Map<string, string>(); // 'board/no' -> status
  const posts = new Map<string, ChanPostInsert>();
  const calls = { saveThread: 0 };
  const store: Deps['store'] = {
    hasBoard: async (board) => [...ledger.keys()].some((k) => k.startsWith(`${board}/`)),
    known: async (board, nos) => new Set(nos.filter((n) => ledger.has(`${board}/${n}`))),
    markBaseline: async (board, nos) => void nos.forEach((n) => ledger.set(`${board}/${n}`, 'baseline')),
    saveThread: async (board, no, rows) => {
      calls.saveThread++;
      let added = 0;
      for (const r of rows) {
        if (posts.has(r.externalId)) continue;
        posts.set(r.externalId, r);
        added++;
      }
      ledger.set(`${board}/${no}`, 'fetched');
      return { posts: added };
    },
    markGone: async (board, no) => void ledger.set(`${board}/${no}`, 'gone'),
  };
  return { store, ledger, posts, calls };
}

// A fake 4chan: each board has an archive list (oldest first) and its threads; a thread can be gone or failing.
const realThread = parseThread(
  JSON.parse(readFileSync(new URL('./threads/g-110033045.json', import.meta.url), 'utf8')),
); // 8 posts
const threadWithNo = (no: number) =>
  realThread.map((p, i) => ({ ...p, no: i === 0 ? no : no + i, resto: i === 0 ? 0 : no }));

function fakeChan(
  boards: Record<string, number[]>,
  opts: { gone?: number[]; failing?: number[]; modified?: string } = {},
) {
  const requests: string[] = [];
  const state = { boards: { ...boards }, modified: opts.modified ?? 'm1' };
  const client: Deps['client'] = {
    getArchive: async (board, since): Promise<ArchiveResult> => {
      requests.push(`archive ${board}${since ? ` since ${since}` : ''}`);
      if (since === state.modified) return { notModified: true };
      return { notModified: false, ids: state.boards[board] ?? [], lastModified: state.modified };
    },
    getThread: async (board, no): Promise<ThreadResult> => {
      requests.push(`thread ${board}/${no}`);
      if (opts.failing?.includes(no)) throw new Error('4chan: HTTP 503 after 3 tries');
      if (opts.gone?.includes(no)) return { gone: true };
      return { gone: false, posts: threadWithNo(no) };
    },
  };
  return { client, requests, state };
}

const NOW = new Date('2026-10-15T12:00:00Z');
function run(
  fc: ReturnType<typeof fakeChan>,
  db: ReturnType<typeof fakeStore>,
  extra: Partial<Deps> = {},
  lastModified = new Map<string, string | null>(),
) {
  const lines: string[] = [];
  const summary = archivePass({
    client: fc.client,
    store: db.store,
    now: () => NOW,
    lastModified,
    log: (l) => lines.push(l),
    boards: Object.keys(fc.state.boards),
    ...extra,
  });
  return { summary, lines, lastModified };
}

describe('archivePass', () => {
  it('on the first sight of a board it skips the whole archive list as history and reads nothing', async () => {
    const fc = fakeChan({ g: [100, 200, 300] });
    const db = fakeStore();
    const s = await run(fc, db).summary;
    expect(s).toMatchObject({ baselined: 3, fetched: 0, posts: 0 });
    expect(fc.requests).toEqual(['archive g']);
    expect([...db.ledger.values()]).toEqual(['baseline', 'baseline', 'baseline']);
    expect(db.posts.size).toBe(0);
  });

  it('then reads only the threads that were not there, once each, whole, and writes them down', async () => {
    const fc = fakeChan({ g: [100, 200, 300] });
    const db = fakeStore();
    await run(fc, db).summary; // first sight
    fc.state.boards.g = [100, 200, 300, 400, 500];
    fc.state.modified = 'm2';
    const s = await run(fc, db).summary;
    expect(s).toMatchObject({ fetched: 2, posts: 16, gone: 0, errors: 0, baselined: 0 });
    expect(fc.requests.filter((r) => r.startsWith('thread'))).toEqual(['thread g/400', 'thread g/500']);
    expect(db.ledger.get('g/400')).toBe('fetched');
    expect(db.posts.size).toBe(16);
    expect([...db.posts.keys()]).toContain('g/400');
    expect([...db.posts.keys()]).toContain('g/407');
  });

  it('never reads a thread twice: a pass after the same list changes nothing', async () => {
    const fc = fakeChan({ g: [100] });
    const db = fakeStore();
    await run(fc, db).summary;
    fc.state.boards.g = [100, 400];
    fc.state.modified = 'm2';
    await run(fc, db).summary;
    fc.state.modified = 'm3'; // the list changed but holds nothing new
    const s = await run(fc, db).summary;
    expect(s).toMatchObject({ fetched: 0, posts: 0 });
    expect(db.calls.saveThread).toBe(1);
  });

  it('asks again with the Last-Modified it was given, and a 304 ends the board there', async () => {
    const fc = fakeChan({ g: [100, 400] });
    const db = fakeStore();
    db.store.markBaseline('g', [100]);
    const lm = new Map<string, string | null>();
    await run(fc, db, {}, lm).summary;
    expect(lm.get('g')).toBe('m1');
    fc.requests.length = 0;
    const s = await run(fc, db, {}, lm).summary;
    expect(fc.requests).toEqual(['archive g since m1']);
    expect(s.fetched).toBe(0);
  });

  it('lets a restart change nothing: the ledger decides, not the memory of the process', async () => {
    const fc = fakeChan({ g: [100, 200] });
    const db = fakeStore();
    await run(fc, db).summary; // first sight: both are history
    fc.state.boards.g = [100, 200, 300];
    fc.state.modified = 'm2';
    await run(fc, db, {}, new Map()).summary; // a "restarted" process: its memory is empty
    await run(fc, db, {}, new Map()).summary; // and again
    expect(db.calls.saveThread).toBe(1);
    expect(fc.requests.filter((r) => r === 'thread g/100' || r === 'thread g/200')).toEqual([]); // history is not read after a restart
  });

  it('writes down a thread that answers 404 as gone, with no posts, and does not ask again', async () => {
    const fc = fakeChan({ g: [100, 400, 500] }, { gone: [400] });
    const db = fakeStore();
    db.store.markBaseline('g', [100]);
    const s = await run(fc, db).summary;
    expect(s).toMatchObject({ gone: 1, fetched: 1 });
    expect(db.ledger.get('g/400')).toBe('gone');
    expect([...db.posts.keys()].some((k) => k.startsWith('g/40'))).toBe(false);
    fc.requests.length = 0;
    await run(fc, db).summary;
    expect(fc.requests.filter((r) => r.startsWith('thread'))).toEqual([]);
  });

  it('skips a thread that fails, leaves it unwritten so the next pass tries it again, and goes on with the others', async () => {
    const fc = fakeChan({ g: [100, 400, 500] }, { failing: [400] });
    const db = fakeStore();
    db.store.markBaseline('g', [100]);
    const lm = new Map<string, string | null>();
    const s = await run(fc, db, {}, lm).summary;
    expect(s).toMatchObject({ errors: 1, fetched: 1 });
    expect(db.ledger.has('g/400')).toBe(false);
    expect(db.ledger.get('g/500')).toBe('fetched');
    expect(lm.has('g')).toBe(false); // so the next pass reads the list again, not a 304
  });

  it('drops a board for the pass after five failures in a row, and still does the other boards', async () => {
    const fc = fakeChan({ g: [1, 2, 3, 4, 5, 6, 7, 8], biz: [900, 901] }, { failing: [2, 3, 4, 5, 6, 7, 8] });
    const db = fakeStore();
    db.store.markBaseline('g', [1]);
    db.store.markBaseline('biz', [800]);
    const s = await run(fc, db).summary;
    expect(s.failedBoards).toEqual(['g']);
    expect(fc.requests.filter((r) => r.startsWith('thread g/'))).toHaveLength(5);
    expect(db.ledger.get('biz/900')).toBe('fetched');
  });

  it('reads at most the cap in a pass, oldest first, and leaves the rest for the next one', async () => {
    const fc = fakeChan({ g: [100, 410, 420, 430, 440] });
    const db = fakeStore();
    db.store.markBaseline('g', [100]);
    const lm = new Map<string, string | null>();
    const s = await run(fc, db, { maxThreadsPerRun: 2 }, lm).summary;
    expect(s).toMatchObject({ fetched: 2, deferred: 2 });
    expect(fc.requests.filter((r) => r.startsWith('thread'))).toEqual(['thread g/410', 'thread g/420']);
    expect(lm.has('g')).toBe(false);
    const next = await run(fc, db, { maxThreadsPerRun: 2 }, lm).summary;
    expect(next).toMatchObject({ fetched: 2, deferred: 0 });
    expect(db.ledger.get('g/440')).toBe('fetched');
  });

  it('stops before the next thread when asked to, and the threads it did not read are read by the next pass', async () => {
    const fc = fakeChan({ g: [100, 410, 420, 430] });
    const db = fakeStore();
    db.store.markBaseline('g', [100]);
    const lm = new Map<string, string | null>();
    const s = await run(fc, db, { shouldStop: () => fc.requests.filter((r) => r.startsWith('thread')).length >= 1 }, lm)
      .summary;
    expect(s.fetched).toBe(1);
    expect(db.ledger.get('g/410')).toBe('fetched');
    expect(db.ledger.has('g/420')).toBe(false);
    expect(lm.has('g')).toBe(false);
    expect((await run(fc, db, {}, lm).summary).fetched).toBe(2);
  });

  it('counts the cap over all boards, not per board', async () => {
    const fc = fakeChan({ g: [100, 410, 420], biz: [800, 810, 820] });
    const db = fakeStore();
    db.store.markBaseline('g', [100]);
    db.store.markBaseline('biz', [800]);
    const s = await run(fc, db, { maxThreadsPerRun: 3 }).summary;
    expect(s.fetched).toBe(3);
    expect(s.deferred).toBe(1);
  });

  it('carries on with the other boards when one archive list fails', async () => {
    const fc = fakeChan({ g: [100, 400], biz: [800, 810] });
    const failingFirst: Deps['client'] = {
      ...fc.client,
      getArchive: async (b, s) => (b === 'g' ? Promise.reject(new Error('HTTP 503')) : fc.client.getArchive(b, s)),
    };
    const db = fakeStore();
    db.store.markBaseline('g', [100]);
    db.store.markBaseline('biz', [800]);
    const s = await archivePass({
      client: failingFirst,
      store: db.store,
      now: () => NOW,
      lastModified: new Map(),
      log: () => {},
      boards: ['g', 'biz'],
    });
    expect(s.failedBoards).toEqual(['g']);
    expect(db.ledger.get('biz/810')).toBe('fetched');
  });

  it('does nothing, and says so, for an empty archive list on the first sight of a board', async () => {
    const fc = fakeChan({ g: [] });
    const db = fakeStore();
    const r = run(fc, db);
    expect(await r.summary).toMatchObject({ baselined: 0, fetched: 0 });
    expect(r.lines.join('\n')).toMatch(/empty/);
  });
});
