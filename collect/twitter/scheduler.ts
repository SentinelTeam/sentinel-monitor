// The queue is twitter_accounts: claim a due account with a lease, then reschedule or record the failure.
// Same design as collect/reddit/scheduler.ts, with one job per account (its timeline).
import { client as sql } from '../../store/db';

export interface Claimed {
  id: number;
  username: string;
  tier: number;
  intervalSeconds: number;
  newestTweetId: string | null;
  consecutiveErrors: number;
}

export interface JobResult {
  newItems: number;
  requests: number;
  truncated: boolean; // hit the page limit before reaching tweets we already had
  baseline: boolean; // first poll of this account: a full page says nothing about its pace
  newestTweetId: string | null;
  userId: string | null;
  detail: string;
  entries?: number; // timeline entries the API returned
  skipped?: number; // of those, left out because their author could not be told (nothing stored for them)
}

// The API returned nothing for this username twice in a row.
export class AccountNotFound extends Error {}

const LEASE_SECONDS = 5 * 60;

// Interval range per tier, in seconds (docs/designs/twitter-collector.html, figure 2).
const TIER_BOUNDS: Record<number, [number, number]> = {
  0: [5 * 60, 30 * 60],
  1: [15 * 60, 6 * 3600],
  2: [30 * 60, 24 * 3600],
};
const TARGET_NEW = 10; // half a page: most polls need one request and still reach known tweets

// The most urgent due account (lowest tier first, then the longest overdue), claimed with a lease.
// Two workers can pick the same candidate; only one wins the conditional UPDATE, the other retries.
export async function claimJob(): Promise<Claimed | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const [candidate] = await sql<{ id: number }[]>`
      SELECT id FROM twitter_accounts
      WHERE status = 'active' AND next_poll_at <= now()
        AND (claimed_until IS NULL OR claimed_until < now())
      ORDER BY tier, next_poll_at
      LIMIT 1`;
    if (!candidate) return null;

    const [claimed] = await sql<Claimed[]>`
      UPDATE twitter_accounts
      SET claimed_until = now() + make_interval(secs => ${LEASE_SECONDS})
      WHERE id = ${candidate.id}
        AND (claimed_until IS NULL OR claimed_until < now())
      RETURNING id::int, username, tier, interval_seconds AS "intervalSeconds",
                newest_tweet_id AS "newestTweetId", consecutive_errors AS "consecutiveErrors"`;
    if (claimed) return claimed;
  }
  return null;
}

// Fewer new tweets than the target → poll less often; more → more often. At most ×2 per step,
// always inside the tier's range. Hitting the page limit means we're behind: halve.
export function adaptInterval(current: number, tier: number, result: JobResult): number {
  const [min, max] = TIER_BOUNDS[tier] ?? TIER_BOUNDS[2]!;
  if (result.baseline) return Math.min(max, Math.max(min, current));
  const factor = result.truncated ? 0.5 : Math.min(2, Math.max(0.5, TARGET_NEW / Math.max(result.newItems, 1)));
  return Math.round(Math.min(max, Math.max(min, current * factor)));
}

export async function reschedule(job: Claimed, intervalSeconds: number, result: JobResult): Promise<void> {
  await sql`
    UPDATE twitter_accounts
    SET next_poll_at = now() + make_interval(secs => ${intervalSeconds}),
        interval_seconds = ${intervalSeconds},
        claimed_until = NULL,
        newest_tweet_id = coalesce(${result.newestTweetId}, newest_tweet_id),
        user_id = coalesce(${result.userId}, user_id),
        consecutive_errors = 0,
        last_error = NULL
    WHERE id = ${job.id}`;
}

// Not found twice in a row → not_found, no longer polled. Anything else: back off,
// interval × 2^errors, at most a day.
export async function recordFailure(job: Claimed, error: unknown): Promise<string> {
  // Drizzle wraps database errors as "Failed query: <the whole SQL>"; the reason is in `cause`.
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const message = (cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
  const errors = job.consecutiveErrors + 1;
  if (error instanceof AccountNotFound && errors >= 2) {
    await sql`
      UPDATE twitter_accounts
      SET status = 'not_found', claimed_until = NULL, consecutive_errors = ${errors}, last_error = ${message}
      WHERE id = ${job.id}`;
    return 'not found twice → not_found, no longer polled';
  }
  const backoff = Math.min(job.intervalSeconds * 2 ** errors, 24 * 3600);
  await sql`
    UPDATE twitter_accounts
    SET next_poll_at = now() + make_interval(secs => ${backoff}),
        claimed_until = NULL,
        consecutive_errors = ${errors},
        last_error = ${message}
    WHERE id = ${job.id}`;
  return `error #${errors}, retry in ${Math.round(backoff / 60)}m: ${message.slice(0, 120)}`;
}

// Seconds until the next account is due (0 if one is due now), or null if nothing is scheduled.
export async function secondsUntilNextJob(): Promise<number | null> {
  const [row] = await sql<{ s: number | null }[]>`
    SELECT extract(epoch FROM min(next_poll_at) - now())::float AS s
    FROM twitter_accounts WHERE status = 'active'`;
  return row?.s === null || row?.s === undefined ? null : Math.max(0, row.s);
}
