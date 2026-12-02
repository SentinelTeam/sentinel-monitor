// The filter in front of stage 1, live (docs/designs/comment-prefilter.md): takes the Reddit comments that WAIT for stage 1 and have no score yet, newest first, asks
// the filter endpoint (a classifier you host yourself: FILTER_URL) for P(stage 1 passes it) in one big request, saves the scores in filter_scores, and skips the
// comments below the cut. It runs in the filter-shadow worker (analyze/commands/comment-filter.ts) when COMMENT_FILTER=on, in batches and every few minutes: a request per
// stage 1 claim would keep the GPU on all day.
//   judged post only  the model reads the post's verdict (as in training and in the tests of the cut); a comment whose post has none yet is not scored. Stage 1 holds a
//                     comment back until it has a score or has waited COMMENT_FILTER.holdMinutes, so those wait and are then asked as before.
//   fail open         an endpoint that is down, slow or answers something unusable throws: nothing of the batch is saved or skipped, and the runner waits.
//   skip              only a comment nobody holds (no lease) and still pending_1; one that stage 1 took meanwhile is asked. Every auditEvery-th is left for stage 1.
//   idempotent        INSERT ... ON CONFLICT DO NOTHING on (item, model).
//   daily cap         at most COMMENT_FILTER.perDay scores in any 24 hours.
import { client as sql } from '../../store/db';
import { COMMENT_FILTER, FILTER_SHADOW, PIPELINE } from '../config';
import { dropsComment, FILTER_REASON, type FilterConfig } from '../lib/comment-filter';
import { scoreRemote } from './filter-shadow';

interface Row {
  id: number;
  post_title: string | null;
  post_state: string | null;
  comment: string;
}

const JUDGED = ['rejected_1', 'pending_2', 'rejected_2', 'ready', 'reported']; // a post stage 1 has judged: as in filter-shadow.ts

// The comment is read in a LATERAL with OFFSET 0 so that the plan starts from the waiting items, newest first (the index on state, kind, id), and
// looks each comment up by its id. Left to itself the planner read every comment of the last day to match them with a few thousand waiting ones.
async function waiting(limit: number): Promise<Row[]> {
  return sql<Row[]>`
    SELECT a.id::int AS id, p.title AS post_title, ap.state AS post_state, left(c.body, ${FILTER_SHADOW.clipChars}) AS comment
    FROM analyzable_items a
    JOIN LATERAL (
      SELECT c.post_id, c.body FROM reddit_comments c
      WHERE c.id = a.reddit_comment_id
        AND (${PIPELINE.commentMaxAgeHours}::int <= 0 OR c.published_at > now() - make_interval(hours => ${PIPELINE.commentMaxAgeHours}::int))
      OFFSET 0
    ) c ON true
    JOIN reddit_posts p ON p.id = c.post_id
    JOIN analyzable_items ap ON ap.reddit_post_id = p.id AND ap.state = ANY(${JUDGED}::text[])
    WHERE a.kind = 'reddit_comment' AND a.state = 'pending_1'
      AND NOT EXISTS (SELECT 1 FROM filter_scores f WHERE f.item_id = a.id AND f.model = ${FILTER_SHADOW.model})
    ORDER BY a.id DESC
    LIMIT ${limit}`;
}

// One slice: one request. Returns how many comments were scored (0: nothing to do, or today's quota is used up: the caller waits).
export async function filterLiveOnce(
  score: (rows: Row[]) => Promise<number[]> = scoreRemote,
  cfg: FilterConfig = COMMENT_FILTER,
): Promise<number> {
  const [done] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM filter_scores
    WHERE model = ${FILTER_SHADOW.model} AND scored_at > now() - interval '24 hours'`;
  const room = COMMENT_FILTER.perDay - (done?.n ?? 0);
  if (room <= 0) return 0;
  const rows = await waiting(Math.min(FILTER_SHADOW.batch, room));
  if (!rows.length) return 0;
  const scores = await score(rows);
  const ids = rows.map((r) => r.id);
  await sql`
    INSERT INTO filter_scores (item_id, model, score)
    SELECT * FROM unnest(${ids}::bigint[], ${rows.map(() => FILTER_SHADOW.model)}::text[], ${scores}::double precision[])
    ON CONFLICT DO NOTHING`;
  const below = ids.filter((id, n) => dropsComment({ queueId: id, score: scores[n]! }, cfg));
  if (below.length)
    await sql`
      UPDATE analyzable_items
      SET state = 'skipped', skip_reason = ${FILTER_REASON}, last_error = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
      WHERE id = ANY(${below}::bigint[]) AND state = 'pending_1' AND (lease_expires_at IS NULL OR lease_expires_at < now())`;
  return rows.length;
}
