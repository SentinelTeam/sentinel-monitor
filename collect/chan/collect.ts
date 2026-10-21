// The archive pass: for every board, find the threads 4chan archived since we last looked, read each one once, whole, and store
// its posts. The client, the database and the clock come in as arguments, so a test can play 4chan and the database.
import { CHAN_CONFIG } from './config';
import type { ArchiveResult, ThreadResult } from './client';
import type { Store } from './store';
import { toRows } from './transform';

export interface Deps {
  client: {
    getArchive: (board: string, ifModifiedSince?: string | null) => Promise<ArchiveResult>;
    getThread: (board: string, no: number) => Promise<ThreadResult>;
  };
  store: Pick<Store, 'hasBoard' | 'known' | 'markBaseline' | 'saveThread' | 'markGone'>; // what the pass needs; the live tier uses the rest of Store
  now: () => Date;
  lastModified: Map<string, string | null>; // the Last-Modified of each board's last archive list; the caller keeps it between passes
  log: (line: string) => void;
  shouldStop?: () => boolean; // checked before each board and each thread: a pass takes minutes and the process must stop in seconds
  boards?: string[];
  maxThreadsPerRun?: number;
  maxConsecutiveErrors?: number;
}

export interface Summary {
  boards: number;
  baselined: number; // threads skipped on purpose, on the first sight of a board
  fetched: number;
  posts: number;
  gone: number;
  errors: number;
  deferred: number; // threads waiting for the next pass because of the cap
  failedBoards: string[];
}

export async function archivePass(deps: Deps): Promise<Summary> {
  const boards = deps.boards ?? CHAN_CONFIG.boards;
  const cap = deps.maxThreadsPerRun ?? CHAN_CONFIG.maxThreadsPerRun;
  const maxErrors = deps.maxConsecutiveErrors ?? CHAN_CONFIG.maxConsecutiveErrors;
  const sum: Summary = {
    boards: boards.length,
    baselined: 0,
    fetched: 0,
    posts: 0,
    gone: 0,
    errors: 0,
    deferred: 0,
    failedBoards: [],
  };
  let readThisPass = 0;

  for (const board of boards) {
    if (deps.shouldStop?.()) break;
    let archive: ArchiveResult;
    try {
      archive = await deps.client.getArchive(board, deps.lastModified.get(board));
    } catch (e) {
      sum.failedBoards.push(board);
      deps.log(`  /${board}/ archive list failed: ${(e as Error).message}`);
      continue;
    }
    if (archive.notModified) continue; // nothing archived since the last pass
    // Only after the list was used does it count as seen: if this pass dies halfway, the next one must not get a 304.
    const seenModified = archive.lastModified;

    // The first time we see a board, its list is history: write it down as skipped, read nothing. (An empty list on the first
    // sight writes nothing, so the first threads that appear later would be taken for history too. Never seen on these boards.)
    if (!(await deps.store.hasBoard(board))) {
      if (archive.ids.length === 0) {
        deps.log(`  /${board}/ archive list is empty: nothing to do yet`);
        continue;
      }
      await deps.store.markBaseline(board, archive.ids);
      sum.baselined += archive.ids.length;
      deps.lastModified.set(board, seenModified);
      deps.log(`  /${board}/ first time seen: ${archive.ids.length} archived threads skipped (forward only)`);
      continue;
    }

    const known = await deps.store.known(board, archive.ids);
    // The list is oldest first, and the oldest are the first to drop off it: they go first.
    const todo = archive.ids.filter((id) => !known.has(id));
    let consecutiveErrors = 0;
    let done = 0;
    for (const id of todo) {
      if (readThisPass >= cap || deps.shouldStop?.()) break;
      let thread: ThreadResult;
      try {
        thread = await deps.client.getThread(board, id);
      } catch (e) {
        sum.errors++;
        deps.log(`  /${board}/${id} failed: ${(e as Error).message}`);
        if (++consecutiveErrors >= maxErrors) {
          sum.failedBoards.push(board);
          deps.log(`  /${board}/ dropped for this pass after ${maxErrors} failures in a row`);
          break;
        }
        continue; // not written down: the next pass tries it again
      }
      consecutiveErrors = 0;
      readThisPass++;
      done++;
      if (thread.gone) {
        await deps.store.markGone(board, id);
        sum.gone++;
      } else {
        const { posts } = await deps.store.saveThread(board, id, toRows(board, thread.posts, deps.now()));
        sum.fetched++;
        sum.posts += posts;
      }
    }

    // The list is skipped by a 304 next time only if every thread of it has been handled. Otherwise (a thread deferred by the cap or
    // failed) the Last-Modified is forgotten, so the next pass reads the list again and finds what is left.
    if (done === todo.length) deps.lastModified.set(board, seenModified);
    else deps.lastModified.delete(board);
    if (done < todo.length && readThisPass >= cap) sum.deferred += todo.length - done;
  }
  return sum;
}
