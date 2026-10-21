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
    const stored =
      await sql`SELECT external_id, board, thread_no, is_op, thread_subject, body, author, url FROM chan_posts ORDER BY external_id`;
    expect(stored.map((r) => r.external_id)).toEqual(['g/1000', 'g/1001', 'g/1002']);
    expect(stored.map((r) => r.is_op)).toEqual([true, false, false]);
    expect(stored.every((r) => r.thread_no === '1000' || r.thread_no === 1000)).toBe(true);
    expect(stored.every((r) => r.thread_subject === 'A thread' && r.author === null)).toBe(true);
    expect(stored[1]!.body).toBe('>>1000\na reply');
    expect(stored[2]!.body).toBeNull();
    expect(stored[1]!.url).toBe('https://boards.4chan.org/g/thread/1000#p1001');
    expect((await sql`SELECT post_no::text FROM chan_posts ORDER BY post_no`).map((r) => r.post_no)).toEqual([
      '1000',
      '1001',
      '1002',
    ]);
    expect(await sql`SELECT board, thread_no, status FROM chan_threads`).toMatchObject([
      { board: 'g', status: 'fetched' },
    ]);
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

describe('dbStore, for the live tier', () => {
  beforeEach(resetData);

  it('says the newest post it has of each thread, and leaves out a thread it has nothing of', async () => {
    await dbStore.saveThread('g', 1000, rows());
    await dbStore.savePosts(
      toRows(
        'g',
        [
          { no: 2000, resto: 0, time: 1791675221 },
          { no: 2005, resto: 2000, time: 1791675222 },
        ],
        new Date('2026-10-15T12:00:00Z'),
      ),
    );
    await dbStore.savePosts(
      toRows(
        'biz',
        [
          { no: 1000, resto: 0, time: 1791675221 },
          { no: 1500, resto: 1000, time: 1791675222 },
        ],
        new Date('2026-10-15T12:00:00Z'),
      ),
    );
    expect(await dbStore.newestPostNos('g', [1000, 2000, 3000])).toEqual(
      new Map([
        [1000, 1002],
        [2000, 2005],
      ]),
    );
    expect(await dbStore.newestPostNos('biz', [1000, 2000])).toEqual(new Map([[1000, 1500]])); // the same number on another board
    expect(await dbStore.newestPostNos('g', [])).toEqual(new Map());
  });

  it('saves the posts of a live thread without writing the thread down: the archive pass still reads it', async () => {
    expect(await dbStore.savePosts(rows())).toEqual({ posts: 3 });
    expect((await sql`SELECT count(*)::int AS n FROM chan_threads`)[0]!.n).toBe(0);
    expect(await dbStore.savePosts(rows())).toEqual({ posts: 0 }); // the same posts again: nothing is added
    expect(await dbStore.saveThread('g', 1000, rows())).toEqual({ posts: 0 }); // and the archive pass finds them stored, and writes the thread
    expect(await sql`SELECT status FROM chan_threads`).toMatchObject([{ status: 'fetched' }]);
  });
});

describe('migration 0006 (chan_posts.post_no)', () => {
  beforeEach(resetData);

  it('fills post_no from external_id for rows that existed before the column, then makes it NOT NULL', async () => {
    // Undo the migration's last steps, put an old-style row in, and run its SQL again: what a database with rows would go through.
    await sql`DROP INDEX chan_posts_thread_idx`;
    await sql`ALTER TABLE chan_posts DROP COLUMN post_no`;
    await sql`INSERT INTO chan_posts (external_id, published_at, board, thread_no, is_op) VALUES ('g/110033045', now(), 'g', 110033045, true), ('biz/62759715', now(), 'biz', 62759715, true)`;
    const { readFileSync } = await import('node:fs');
    const migration = readFileSync(
      new URL('../../../store/migrations/0006_chan_posts_post_no.sql', import.meta.url),
      'utf8',
    );
    for (const statement of migration.split('--> statement-breakpoint')) await sql.unsafe(statement);
    expect(
      (await sql`SELECT external_id, post_no::text FROM chan_posts ORDER BY external_id`).map((r) => [
        r.external_id,
        r.post_no,
      ]),
    ).toEqual([
      ['biz/62759715', '62759715'],
      ['g/110033045', '110033045'],
    ]);
    await expect(
      sql`INSERT INTO chan_posts (external_id, published_at, board, thread_no, is_op) VALUES ('g/1', now(), 'g', 1, true)`,
    ).rejects.toThrow(/post_no/);
  });
});
