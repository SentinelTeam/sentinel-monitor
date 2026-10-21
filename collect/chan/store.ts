// The collector's side of the database: what it has handled (chan_threads) and what it stores (chan_posts).
// Everything the archive pass needs from the database is in the `Store` interface, so the pass can be tested without one.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../store/db';
import { chanPosts, chanThreads } from '../../store/schema';
import { chunk } from '../_shared/util';
import type { ChanPostInsert } from './transform';

export interface Store {
  // Has the collector handled any thread of this board? False means it has never seen the board: its archive list is history.
  hasBoard(board: string): Promise<boolean>;
  // Which of these threads are in the ledger already, whatever their status.
  known(board: string, threadNos: number[]): Promise<Set<number>>;
  // Write these threads as `baseline`: in the archive list the first time we saw the board, skipped on purpose.
  markBaseline(board: string, threadNos: number[]): Promise<void>;
  // The posts of a thread and its `fetched` row, together: both or neither, so a thread is never marked as read with posts missing.
  saveThread(board: string, threadNo: number, rows: ChanPostInsert[]): Promise<{ posts: number }>;
  // The number of the newest post we have of each of these threads (a thread we have nothing of is not in the map). The live tier
  // compares it with the newest one the catalog shows. An index on (board, thread_no, post_no) answers it.
  newestPostNos(board: string, threadNos: number[]): Promise<Map<number, number>>;
  // Posts of a live thread: stored, and nothing else written. The thread is not marked as read: the archive pass still reads it
  // once it is archived. Returns how many were new.
  savePosts(rows: ChanPostInsert[]): Promise<{ posts: number }>;
  // 4chan answered 404 for a thread it had listed as archived: not asked again.
  markGone(board: string, threadNo: number): Promise<void>;
}

const BATCH = 500;

export const dbStore: Store = {
  async hasBoard(board) {
    const [row] = await db
      .select({ one: sql<number>`1` })
      .from(chanThreads)
      .where(eq(chanThreads.board, board))
      .limit(1);
    return row !== undefined;
  },

  async known(board, threadNos) {
    const found = new Set<number>();
    for (const part of chunk(threadNos, 2000)) {
      const rows = await db
        .select({ no: chanThreads.threadNo })
        .from(chanThreads)
        .where(and(eq(chanThreads.board, board), inArray(chanThreads.threadNo, part)));
      for (const r of rows) found.add(r.no);
    }
    return found;
  },

  async markBaseline(board, threadNos) {
    for (const part of chunk(threadNos, 2000)) {
      await db
        .insert(chanThreads)
        .values(part.map((threadNo) => ({ board, threadNo, status: 'baseline' })))
        .onConflictDoNothing();
    }
  },

  async saveThread(board, threadNo, rows) {
    return db.transaction(async (tx) => {
      let posts = 0;
      for (const part of chunk(rows, BATCH)) {
        // A post stored already (the live tier may have it) is left as it is: the unique index on external_id decides.
        const inserted = await tx.insert(chanPosts).values(part).onConflictDoNothing().returning({ id: chanPosts.id });
        posts += inserted.length;
      }
      await tx.insert(chanThreads).values({ board, threadNo, status: 'fetched' }).onConflictDoNothing();
      return { posts };
    });
  },

  async newestPostNos(board, threadNos) {
    const newest = new Map<number, number>();
    for (const part of chunk(threadNos, 2000)) {
      const rows = await db
        .select({ threadNo: chanPosts.threadNo, newest: sql<string>`max(${chanPosts.postNo})` })
        .from(chanPosts)
        .where(and(eq(chanPosts.board, board), inArray(chanPosts.threadNo, part)))
        .groupBy(chanPosts.threadNo);
      for (const r of rows) newest.set(r.threadNo, Number(r.newest));
    }
    return newest;
  },

  async savePosts(rows) {
    let posts = 0;
    for (const part of chunk(rows, BATCH)) {
      const inserted = await db.insert(chanPosts).values(part).onConflictDoNothing().returning({ id: chanPosts.id });
      posts += inserted.length;
    }
    return { posts };
  },

  async markGone(board, threadNo) {
    await db.insert(chanThreads).values({ board, threadNo, status: 'gone' }).onConflictDoNothing();
  },
};
