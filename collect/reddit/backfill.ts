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
  oldest?: string; // ISO time of the oldest post read: how far back it got (only useful when truncated)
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
    if (e instanceof RedditError && (e.status === 403 || e.status === 404))
      result.skipped = `${e.status}: private, banned or gone`;
    else result.error = (e as Error).message;
  }
  // Even after an error the pages already read are worth keeping: they are real posts.
  result.seen = keep.length;
  if (keep.length) result.oldest = new Date(Math.min(...keep.map((p) => p.created_utc)) * 1000).toISOString();
  if (keep.length) result.saved = (await savePosts(keep, sub.id, opts.now ?? new Date())).inserted;
  result.truncated = !result.skipped && !result.error && !reachedCutoff && !endOfListing;
  return result;
}

// "claudeai: reached 2026-10-02 01:34 UTC, 1.6 h short of 2026-10-02": how far a subreddit that hit the ceiling got.
export function describeCut(r: SubResult, cutoff: Date): string {
  if (!r.oldest) return `${r.name}: nothing read`;
  const short = (new Date(r.oldest).getTime() - cutoff.getTime()) / 3_600_000;
  const when = r.oldest.slice(0, 16).replace('T', ' ');
  const how = short < 48 ? `${short.toFixed(1)} h short` : `${(short / 24).toFixed(1)} days short`;
  return `${r.name}: reached ${when} UTC, ${how} of ${cutoff.toISOString().slice(0, 10)}`;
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
  skip?: Set<string>; // lowercase names already done in an earlier run (--resume)
  onDone?: (result: SubResult) => void | Promise<void>; // after each subreddit, so the caller can record its progress
  shouldStop?: () => boolean; // checked before each subreddit: stop taking new ones, finish the ones in flight
  log?: (message: string) => void;
}

export interface BackfillResult {
  alreadyDone: number; // skipped because an earlier run did them
  notStarted: number; // left over because shouldStop turned true
  subreddits: number;
  requests: number;
  seen: number;
  saved: number;
  truncated: SubResult[]; // hit the 1,000-post ceiling before the cutoff, the ones furthest from it first
  skipped: SubResult[];
  failed: SubResult[];
}

export async function runRedditBackfill(opts: BackfillOptions): Promise<BackfillResult> {
  const log = opts.log ?? (() => {});
  const wait = rateLimiter(opts.maxRpm ?? 60);
  const todo = opts.subs.filter((s) => !opts.skip?.has(s.name.toLowerCase()));
  const result: BackfillResult = {
    alreadyDone: opts.subs.length - todo.length,
    notStarted: 0,
    subreddits: todo.length,
    requests: 0,
    seen: 0,
    saved: 0,
    truncated: [],
    skipped: [],
    failed: [],
  };
  const queue = [...todo];
  const started = Date.now();
  let done = 0;

  const worker = async () => {
    for (let sub = queue.shift(); sub; sub = opts.shouldStop?.() ? undefined : queue.shift()) {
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
      if (!r.error) await opts.onDone?.(r); // a failed subreddit is not recorded as done: the next run tries it again
      done++;
      if (done % 25 === 0 || done === todo.length) {
        const mins = (Date.now() - started) / 60_000;
        const eta = done < todo.length ? ` · about ${Math.ceil((mins / done) * (todo.length - done))} min left` : '';
        log(
          `${done}/${todo.length} subreddits · ${result.requests} requests · ${result.seen} posts read · ${result.saved} new saved${eta}`,
        );
      }
    }
  };
  await Promise.all(Array.from({ length: opts.workers ?? 4 }, worker));
  result.notStarted = queue.length;
  result.truncated.sort((a, b) => (b.oldest ?? '').localeCompare(a.oldest ?? '')); // newest "oldest post" = furthest from the cutoff
  return result;
}
