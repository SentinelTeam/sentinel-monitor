// The live tier: while a thread is alive, read it again whenever it has a post we do not have, and store the new posts. One cycle
// looks at the catalog of every board (every thread alive on it). The client, the store and the clock come in as arguments.
//
// The decision needs no memory: a thread is read when the newest post the catalog shows is newer than the newest post we have
// stored of it (or when we have none). So a restart costs nothing, a read that failed is simply tried again next cycle, and a post
// a moderator deletes cannot make us miss a new one, which comparing counts of replies would. Nothing is written to chan_threads:
// the archive pass still reads every thread once more when it is archived, and fills any gap.
import { CHAN_CONFIG } from './config';
import type { CatalogResult, ThreadResult } from './client';
import type { Store } from './store';
import { toRows } from './transform';

export interface LiveDeps {
  client: {
    getCatalog: (board: string, ifModifiedSince?: string | null) => Promise<CatalogResult>;
    getThread: (board: string, no: number) => Promise<ThreadResult>;
  };
  store: Pick<Store, 'newestPostNos' | 'savePosts'>;
  now: () => Date;
  lastModified: Map<string, string | null>; // the Last-Modified of each board's last catalog; the caller keeps it between cycles
  log: (line: string) => void;
  shouldStop?: () => boolean; // checked before each board and each thread, so that stopping does not wait for the cycle
  boards?: string[];
  maxFetchesPerCycle?: number;
  maxConsecutiveErrors?: number;
}

export interface LiveSummary {
  boards: number;
  unchangedBoards: number; // answered 304
  threads: number; // alive on the boards that were read
  fetched: number;
  posts: number; // new posts stored
  gone: number; // alive in the catalog, 404 when asked: deleted or archived in between; the archive pass has what it can
  errors: number;
  deferred: number; // threads waiting for the next cycle because of the cap
  failedBoards: string[];
}

export async function liveCycle(deps: LiveDeps): Promise<LiveSummary> {
  const boards = deps.boards ?? CHAN_CONFIG.boards;
  const cap = deps.maxFetchesPerCycle ?? CHAN_CONFIG.maxFetchesPerCycle;
  const maxErrors = deps.maxConsecutiveErrors ?? CHAN_CONFIG.maxConsecutiveErrors;
  const sum: LiveSummary = {
    boards: boards.length,
    unchangedBoards: 0,
    threads: 0,
    fetched: 0,
    posts: 0,
    gone: 0,
    errors: 0,
    deferred: 0,
    failedBoards: [],
  };
  let readThisCycle = 0;

  for (const board of boards) {
    if (deps.shouldStop?.()) break;
    let catalog: CatalogResult;
    try {
      catalog = await deps.client.getCatalog(board, deps.lastModified.get(board));
    } catch (e) {
      sum.failedBoards.push(board);
      deps.log(`  /${board}/ catalog failed: ${(e as Error).message}`);
      continue;
    }
    if (catalog.notModified) {
      sum.unchangedBoards++;
      continue;
    }
    sum.threads += catalog.threads.length;

    const stored = await deps.store.newestPostNos(
      board,
      catalog.threads.map((t) => t.no),
    );
    // Threads with something new, the most recently active first: after a restart or a long stop there may be more than the cap.
    const todo = catalog.threads
      .filter((t) => (stored.get(t.no) ?? 0) < t.newestNo)
      .sort((a, b) => b.lastModified - a.lastModified);

    let consecutiveErrors = 0;
    let done = 0;
    for (const t of todo) {
      if (readThisCycle >= cap || deps.shouldStop?.()) break;
      let thread: ThreadResult;
      try {
        thread = await deps.client.getThread(board, t.no);
      } catch (e) {
        sum.errors++;
        deps.log(`  /${board}/${t.no} failed: ${(e as Error).message}`);
        if (++consecutiveErrors >= maxErrors) {
          sum.failedBoards.push(board);
          deps.log(`  /${board}/ dropped for this cycle after ${maxErrors} failures in a row`);
          break;
        }
        continue;
      }
      consecutiveErrors = 0;
      readThisCycle++;
      done++;
      if (thread.gone) {
        sum.gone++;
        continue;
      }
      // Only the posts newer than what we have: the rest are stored already.
      const have = stored.get(t.no) ?? 0;
      const rows = toRows(board, thread.posts, deps.now()).filter((r) => r.postNo > have);
      if (rows.length) sum.posts += (await deps.store.savePosts(rows)).posts;
      sum.fetched++;
    }

    // The next cycle may take the 304 only if every thread of this catalog with something new has been read.
    if (done === todo.length) deps.lastModified.set(board, catalog.lastModified);
    else deps.lastModified.delete(board);
    if (done < todo.length && readThisCycle >= cap) sum.deferred += todo.length - done;
  }
  return sum;
}
