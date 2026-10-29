// One-off cleanup of the comments that are waiting for stage 1 and are already too old (PIPELINE.commentMaxAgeHours): they end `skipped` with the reason
// `stale-comment`. Stage 1 takes the newest first, so after an outage or a long backlog the old ones sit at the back for ever, and they hold the daily
// report back (reportDue waits for every item enqueued before the day's end, up to reportMaxWaitMinutes). New ones are skipped by stage 1 itself;
// this clears what is already there. Run: pnpm analyze:expire-comments (a dry run: it only counts) and add --apply to do it.
// Safe to repeat and to run while `analyze` runs: it works in small chunks, takes only comments still pending_1 that no worker holds (a lease), and
// skips rows another statement has locked. To undo: UPDATE analyzable_items SET state = 'pending_1', skip_reason = NULL WHERE skip_reason = 'stale-comment'.
import { client as sql } from '../../store/db';
import { STALE_REASON } from './age';

export interface ExpireResult {
  cutoff: string;
  candidates: number; // how many comments are old and waiting, not held by a worker
  skipped: number; // how many were skipped (0 in a dry run)
}

export async function expireStaleComments(opts: {
  hours: number;
  apply: boolean;
  chunk?: number;
  pauseMs?: number;
  log?: (line: string) => void;
}): Promise<ExpireResult> {
  const { hours, apply, chunk = 20_000, pauseMs = 200, log = () => {} } = opts;
  if (!(hours > 0)) throw new Error('hours must be above 0');
  const cutoff = new Date(Date.now() - hours * 3_600_000).toISOString();
  const [count] = await sql<{ n: string }[]>`
    SELECT count(*)::text AS n FROM analyzable_items a JOIN reddit_comments c ON c.id = a.reddit_comment_id
    WHERE a.kind = 'reddit_comment' AND a.state = 'pending_1' AND (a.lease_expires_at IS NULL OR a.lease_expires_at < now())
      AND c.published_at < ${cutoff}::timestamptz`;
  const candidates = Number(count!.n);
  log(`${candidates.toLocaleString('en-US')} comments waiting for stage 1 were published before ${cutoff}`);
  if (!apply) return { cutoff, candidates, skipped: 0 };
  let skipped = 0;
  for (;;) {
    const rows = await sql`
      UPDATE analyzable_items SET state = 'skipped', skip_reason = ${STALE_REASON}, updated_at = now()
      WHERE id IN (
        SELECT a.id FROM analyzable_items a JOIN reddit_comments c ON c.id = a.reddit_comment_id
        WHERE a.kind = 'reddit_comment' AND a.state = 'pending_1' AND (a.lease_expires_at IS NULL OR a.lease_expires_at < now())
          AND c.published_at < ${cutoff}::timestamptz
        ORDER BY a.id LIMIT ${chunk} FOR UPDATE OF a SKIP LOCKED)
      RETURNING id`;
    skipped += rows.length;
    if (rows.length) log(`skipped ${skipped.toLocaleString('en-US')} of ${candidates.toLocaleString('en-US')}`);
    if (rows.length < chunk) break;
    await new Promise((r) => setTimeout(r, pauseMs));
  }
  return { cutoff, candidates, skipped };
}
