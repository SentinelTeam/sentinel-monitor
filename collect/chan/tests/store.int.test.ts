// The collector's database rules, against the local test database.
import { beforeEach, describe, expect, it } from 'vitest';
import { resetData } from '../../../test/db';
import { client as sql } from '../../../store/db';
import { dbStore } from '../store';
import { toRows } from '../transform';
import type { ChanPost } from '../types';

const posts: ChanPost[] = [
  { no: 1000, resto: 0, time: 1791675221, sub: 'A thread', com: 'first &gt;&gt; post' },
  { no: 1001, resto: 1000, time: 1791675300, com: '<a href="#p1000" class="quotelink">&gt;&gt;1000</a><br>a reply' },
  { no: 1002, resto: 1000, time: 1791675400 }, // a picture and nothing else
];
const rows = () => toRows('g', posts, new Date('2026-10-15T12:00:00Z'));

describe('dbStore', () => {
  beforeEach(resetData);

  it('saves a thread: every post as a row, and the thread as fetched, together', async () => {
    expect(await dbStore.saveThread('g', 1000, rows())).toEqual({ posts: 3 });
    const stored = await sql`SELECT external_id, board, thread_no, is_op, thread_subject, body, author, url FROM chan_posts ORDER BY external_id`;
    expect(stored.map((r) => r.external_id)).toEqual(['g/1000', 'g/1001', 'g/1002']);
    expect(stored.map((r) => r.is_op)).toEqual([true, false, false]);
    expect(stored.every((r) => r.thread_no === '1000' || r.thread_no === 1000)).toBe(true);
    expect(stored.every((r) => r.thread_subject === 'A thread' && r.author === null)).toBe(true);
    expect(stored[1]!.body).toBe('>>1000\na reply');
    expect(stored[2]!.body).toBeNull();
    expect(stored[1]!.url).toBe('https://boards.4chan.org/g/thread/1000#p1001');
    expect(await sql`SELECT board, thread_no, status FROM chan_threads`).toMatchObject([{ board: 'g', status: 'fetched' }]);
  });

  it('stores nothing twice: saving the same thread again adds no post', async () => {
    await dbStore.saveThread('g', 1000, rows());
    expect(await dbStore.saveThread('g', 1000, rows())).toEqual({ posts: 0 });
    expect((await sql`SELECT count(*)::int AS n FROM chan_posts`)[0]!.n).toBe(3);
    expect((await sql`SELECT count(*)::int AS n FROM chan_threads`)[0]!.n).toBe(1);
  });

  it('counts only the posts that were new when some are stored already (the live tier may have them)', async () => {
    await dbStore.saveThread('g', 1000, rows().slice(0, 2));
    await sql`DELETE FROM chan_threads`; // as if the thread had been followed live and not yet read as archived
    expect(await dbStore.saveThread('g', 1000, rows())).toEqual({ posts: 1 });
  });

  it('writes the posts and the ledger row or neither: a failure halfway leaves no ledger row', async () => {
    const broken = [...rows(), { ...rows()[0]!, externalId: null as unknown as string }]; // violates NOT NULL on the last row
    await expect(dbStore.saveThread('g', 1000, broken)).rejects.toThrow();
    expect((await sql`SELECT count(*)::int AS n FROM chan_posts`)[0]!.n).toBe(0);
    expect((await sql`SELECT count(*)::int AS n FROM chan_threads`)[0]!.n).toBe(0);
  });

  it('knows a board only once a thread of it is written down, and which threads are known', async () => {
    expect(await dbStore.hasBoard('g')).toBe(false);
    await dbStore.markBaseline('g', [10, 20, 30]);
    expect(await dbStore.hasBoard('g')).toBe(true);
    expect(await dbStore.hasBoard('biz')).toBe(false);
    expect(await dbStore.known('g', [10, 15, 30, 40])).toEqual(new Set([10, 30]));
    expect(await dbStore.known('biz', [10])).toEqual(new Set());
  });

  it('marks baseline and gone threads without any post, and does not change a thread written down already', async () => {
    await dbStore.markBaseline('g', [10]);
    await dbStore.markGone('g', 11);
    await dbStore.markBaseline('g', [10, 11]); // again: nothing changes
    expect(await sql`SELECT thread_no::text, status FROM chan_threads ORDER BY thread_no`).toMatchObject([
      { thread_no: '10', status: 'baseline' },
      { thread_no: '11', status: 'gone' },
    ]);
    expect((await sql`SELECT count(*)::int AS n FROM chan_posts`)[0]!.n).toBe(0);
  });

  it('handles a long archive list: thousands of ids in one call', async () => {
    const ids = Array.from({ length: 7183 }, (_, i) => 5_000_000 + i);
    await dbStore.markBaseline('v', ids);
    expect((await dbStore.known('v', ids)).size).toBe(7183);
  });
});
