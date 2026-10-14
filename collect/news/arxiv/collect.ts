// One run: read pages of the newest papers until a page has nothing new, and store what is new. The network, the database and
// the clock come in as arguments, so a test can play a day's batch of papers.
import type { NewsArticleInsert } from '../../../store/schema';
import { ARXIV_CONFIG } from './config';
import type { ArxivItem } from './fetch';
import { toArticle } from './transform';

export interface Deps {
  fetchPage: (page: number) => Promise<ArxivItem[]>;
  storedIds: (ids: string[]) => Promise<Set<string>>; // which of these external ids are in the database already
  save: (rows: NewsArticleInsert[]) => Promise<number>; // how many were new
  pause: () => Promise<void>; // between two requests: arXiv asks for one every 3 seconds
  now: Date;
}

export interface RunResult {
  pages: number;
  read: number;
  added: number;
  reachedStored: boolean; // false when it stopped at `maxPages` or at a short page
}

// Stops at the first page whose papers are all stored (a page that is half new and half stored, the edge of a batch, goes on),
// at a short page (the end of the results) or at `maxPages`. Pages are saved one by one, so a run that fails halfway keeps what it read.
export async function collectNewest(deps: Deps): Promise<RunResult> {
  const result: RunResult = { pages: 0, read: 0, added: 0, reachedStored: false };
  for (let page = 0; page < ARXIV_CONFIG.maxPages; page++) {
    if (page > 0) await deps.pause();
    const items = await deps.fetchPage(page);
    result.pages++;
    result.read += items.length;

    const rows = items.map((i) => toArticle(i, deps.now)).filter((r): r is NewsArticleInsert => r !== null);
    const stored = await deps.storedIds(rows.map((r) => r.externalId));
    const fresh = rows.filter((r) => !stored.has(r.externalId));
    if (fresh.length) result.added += await deps.save(fresh);

    if (rows.length > 0 && fresh.length === 0) {
      result.reachedStored = true;
      break;
    }
    if (items.length < ARXIV_CONFIG.pageSize) break;
  }
  return result;
}
