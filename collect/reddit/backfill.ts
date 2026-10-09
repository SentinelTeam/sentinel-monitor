// Deep backfill of posts: page /r/<sub>/new back to a date, for the subreddits we watch. Posts only, no comments.
// The live collector's first poll of a subreddit reads one page (100 posts) as a baseline, so older days are thin; this is
// the deep read the old reddit tool called --backfill-until. Reddit gives at most 1,000 items per listing (10 pages of 100),
// so a subreddit busier than 1,000 posts per backfill window is cut short and reported as such.
// It shares the two Reddit keys with the live collector, so it has its own request rate (maxRpm) and leaves the live
// scheduling alone: it never changes a subreddit's polling interval or failure counters. Every write is the live collector's
// (savePosts), so it is safe to run twice.
import { RedditError } from './client';
import type { Listing, RedditPost } from './listing';
import type { KeyPool } from './pool';
import { savePosts } from './store';

export const MAX_PAGES = 10;

export interface BackfillSub {
  id: number;
  name: string;
}

export interface SubResult {
  name: string;
  pages: number;
  seen: number; // posts read that are newer than the cutoff
  saved: number; // of them, new to us
  truncated: boolean; // 10 pages were not enough to reach the cutoff
  skipped?: string; // private, banned or gone (403, 404): about the subreddit, not a failure
  error?: string;
}

// Page one subreddit's /new back to `cutoff`. `wait` is awaited before every request (the shared rate limit).
export async function backfillSubreddit(
  pool: Pick<KeyPool, 'get'>,
  sub: BackfillSub,
  cutoff: Date,
  opts: { maxPages?: number; wait?: () => Promise<void>; now?: Date } = {},
): Promise<SubResult> {
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const result: SubResult = { name: sub.name, pages: 0, seen: 0, saved: 0, truncated: false };
  const keep: RedditPost[] = [];
  let after: string | undefined;
  let reachedCutoff = false;
  let endOfListing = false;
  try {
    while (result.pages < maxPages) {
      await opts.wait?.();
      const listing = await pool.get<Listing<RedditPost>>(`/r/${sub.name}/new`, { limit: 100, after });
      result.pages++;
      const posts = listing.data.children.filter((c) => c.kind === 't3').map((c) => c.data);
      for (const p of posts) {
        if (p.created_utc * 1000 >= cutoff.getTime()) keep.push(p);
        else reachedCutoff = true; // /new is newest first: everything after this is older still
      }
      after = listing.data.after ?? undefined;
      if (reachedCutoff) break;
      if (!after || posts.length < 100) {
        // A short page is the end of the subreddit's posts only if we have not used all the pages: Reddit's own ceiling
        // (about 1,000 items) also ends with a short last page (995 seen), and that is a cut, not an end.
        if (result.pages < maxPages) endOfListing = true;
        break;
      }
    }
  } catch (e) {
    if (e instanceof RedditError && (e.status === 403 || e.status === 404)) result.skipped = `${e.status}: private, banned or gone`;
    else result.error = (e as Error).message;
  }
  // Even after an error the pages already read are worth keeping: they are real posts.
  result.seen = keep.length;
  if (keep.length) result.saved = (await savePosts(keep, sub.id, opts.now ?? new Date())).inserted;
  result.truncated = !result.skipped && !result.error && !reachedCutoff && !endOfListing;
  return result;
}

// At most `rpm` requests a minute across all workers: each caller waits for the next free slot.
export function rateLimiter(rpm: number, clock: () => number = Date.now): () => Promise<void> {
  const gap = 60_000 / rpm;
  let next = 0;
  return async () => {
    const now = clock();
    const at = Math.max(now, next);
    next = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  };
}

export interface BackfillOptions {
  pool: Pick<KeyPool, 'get'>;
  subs: BackfillSub[];
  cutoff: Date;
  workers?: number;
  maxRpm?: number;
  maxPages?: number;
  log?: (message: string) => void;
}

export interface BackfillResult {
  subreddits: number;
  requests: number;
  seen: number;
  saved: number;
  truncated: SubResult[]; // hit the 1,000-post ceiling before the cutoff
  skipped: SubResult[];
  failed: SubResult[];
}

export async function runRedditBackfill(opts: BackfillOptions): Promise<BackfillResult> {
  const log = opts.log ?? (() => {});
  const wait = rateLimiter(opts.maxRpm ?? 60);
  const result: BackfillResult = { subreddits: opts.subs.length, requests: 0, seen: 0, saved: 0, truncated: [], skipped: [], failed: [] };
  const queue = [...opts.subs];
  const started = Date.now();
  let done = 0;

  const worker = async () => {
    for (let sub = queue.shift(); sub; sub = queue.shift()) {
      const r = await backfillSubreddit(opts.pool, sub, opts.cutoff, { maxPages: opts.maxPages, wait });
      result.requests += r.pages;
      result.seen += r.seen;
      result.saved += r.saved;
      if (r.truncated) result.truncated.push(r);
      if (r.skipped) result.skipped.push(r);
      if (r.error) {
        result.failed.push(r);
        log(`r/${r.name}: FAILED ${r.error}`);
      }
      done++;
      if (done % 25 === 0 || done === opts.subs.length) {
        const mins = (Date.now() - started) / 60_000;
        const eta = done < opts.subs.length ? ` · about ${Math.ceil((mins / done) * (opts.subs.length - done))} min left` : '';
        log(`${done}/${opts.subs.length} subreddits · ${result.requests} requests · ${result.seen} posts read · ${result.saved} new saved${eta}`);
      }
    }
  };
  await Promise.all(Array.from({ length: opts.workers ?? 4 }, worker));
  return result;
}
