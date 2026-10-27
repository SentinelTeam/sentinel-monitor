// The queue is reddit_subreddits: claim a due job with a lease, then reschedule or record the failure.
import { client as sql } from '../../store/db';
import { RedditError } from './client';

export type JobKind = 'posts' | 'comments';

export interface Claimed {
  id: number;
  name: string;
  tier: number;
  kind: JobKind;
  intervalSeconds: number;
  consecutiveErrors: number;
}

export interface JobResult {
  newItems: number;
  requests: number;
  truncated: boolean; // hit the page limit before reaching items we already had
  baseline: boolean; // first poll of this subreddit: a full page says nothing about its pace
  detail: string;
}

const LEASE_SECONDS = 5 * 60;

// Interval range per tier, in seconds (docs/designs/reddit-collector.md).
const TIER_BOUNDS: Record<number, [number, number]> = {
  0: [2 * 60, 10 * 60],
  1: [10 * 60, 60 * 60],
  2: [3600, 6 * 3600],
  3: [6 * 3600, 24 * 3600],
};
const TARGET_NEW = 37; // middle of the 25–50 new items we want per poll

const col = (kind: JobKind) => ({
  next: kind === 'posts' ? 'next_posts_at' : 'next_comments_at',
  lease: kind === 'posts' ? 'posts_claimed_until' : 'comments_claimed_until',
  interval: kind === 'posts' ? 'posts_interval_seconds' : 'comments_interval_seconds',
});

// The most urgent due job (lowest tier first, then the longest overdue), claimed with a lease. A 'sampled' subreddit has posts jobs only.
// Two workers can pick the same candidate; only one wins the conditional UPDATE, the other retries.
export async function claimJob(): Promise<Claimed | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const [candidate] = await sql<{ id: number; kind: JobKind }[]>`
      SELECT id, kind FROM (
        SELECT id, 'posts' AS kind, tier, next_posts_at AS due_at FROM reddit_subreddits
        WHERE status IN ('active', 'sampled') AND next_posts_at <= now()
          AND (posts_claimed_until IS NULL OR posts_claimed_until < now())
        UNION ALL
        SELECT id, 'comments', tier, next_comments_at FROM reddit_subreddits
        WHERE status = 'active' AND next_comments_at <= now()
          AND (comments_claimed_until IS NULL OR comments_claimed_until < now())
      ) due
      ORDER BY tier, due_at
      LIMIT 1`;
    if (!candidate) return null;

    const c = col(candidate.kind);
    const [claimed] = await sql<Omit<Claimed, 'kind'>[]>`
      UPDATE reddit_subreddits
      SET ${sql(c.lease)} = now() + make_interval(secs => ${LEASE_SECONDS})
      WHERE id = ${candidate.id}
        AND (${sql(c.lease)} IS NULL OR ${sql(c.lease)} < now())
      RETURNING id::int, name, tier, ${sql(c.interval)} AS "intervalSeconds", consecutive_errors AS "consecutiveErrors"`;
    if (claimed) return { ...claimed, kind: candidate.kind };
  }
  return null;
}

// Fewer new items than the target → poll less often; more → more often. At most ×2 per step,
// always inside the tier's range. Hitting the page limit means we're behind: halve.
export function adaptInterval(current: number, tier: number, result: JobResult): number {
  const [min, max] = TIER_BOUNDS[tier] ?? TIER_BOUNDS[3]!;
  if (result.baseline) return Math.min(max, Math.max(min, current));
  const factor = result.truncated ? 0.5 : Math.min(2, Math.max(0.5, TARGET_NEW / Math.max(result.newItems, 1)));
  return Math.round(Math.min(max, Math.max(min, current * factor)));
}

export async function reschedule(job: Claimed, intervalSeconds: number): Promise<void> {
  const c = col(job.kind);
  await sql`
    UPDATE reddit_subreddits
    SET ${sql(c.next)} = now() + make_interval(secs => ${intervalSeconds}),
        ${sql(c.interval)} = ${intervalSeconds},
        ${sql(c.lease)} = NULL,
        consecutive_errors = 0,
        last_error = NULL
    WHERE id = ${job.id}`;
}

// 403 → private, 404 → banned: stop polling. Anything else: back off, interval × 2^errors, at most a day.
export async function recordFailure(job: Claimed, error: unknown): Promise<string> {
  const c = col(job.kind);
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  if (error instanceof RedditError && (error.status === 403 || error.status === 404)) {
    const status = error.status === 403 ? 'private' : 'banned';
    await sql`
      UPDATE reddit_subreddits
      SET status = ${status}, ${sql(c.lease)} = NULL, last_error = ${message}
      WHERE id = ${job.id}`;
    return `${error.status} → ${status}, no longer polled`;
  }
  const errors = job.consecutiveErrors + 1;
  const backoff = Math.min(job.intervalSeconds * 2 ** errors, 24 * 3600);
  await sql`
    UPDATE reddit_subreddits
    SET ${sql(c.next)} = now() + make_interval(secs => ${backoff}),
        ${sql(c.lease)} = NULL,
        consecutive_errors = ${errors},
        last_error = ${message}
    WHERE id = ${job.id}`;
  return `error #${errors}, retry in ${Math.round(backoff / 60)}m: ${message.slice(0, 120)}`;
}

// Seconds until the next job is due (0 if one is due now), or null if nothing is scheduled.
export async function secondsUntilNextJob(): Promise<number | null> {
  const [row] = await sql<{ s: number | null }[]>`
    SELECT extract(epoch FROM least(
             min(next_posts_at) FILTER (WHERE status IN ('active', 'sampled')),
             min(next_comments_at) FILTER (WHERE status = 'active')) - now())::float AS s
    FROM reddit_subreddits WHERE status IN ('active', 'sampled')`;
  return row?.s === null || row?.s === undefined ? null : Math.max(0, row.s);
}
