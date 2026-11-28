// Shadow mode of the filter in front of stage 1 (docs/designs/comment-prefilter.md): takes the Reddit comments that stage 1 has already judged and
// that have no score of this model yet, newest first, asks the filter endpoint (a classifier you host yourself: FILTER_URL) for P(stage 1 passes it),
// and saves it in filter_scores. No code reads the scores (they are there to be compared with the stages' verdicts by hand); no comment is dropped or held back.
//   judged only   the verdict is what the score is measured against, and a comment still waiting can be compared with nothing. 'skipped' comments
//                 (the short-under-a-rejected-post rule, too old) never reach stage 1, so they are not scored either.
//   fail open     an endpoint that is down, slow or answers something unusable throws: nothing of the batch is saved and the runner waits.
//   idempotent    INSERT ... ON CONFLICT DO NOTHING on (item, model): two workers that race do the work twice and nothing more.
//   daily cap     at most FILTER_SHADOW.perDay scores in any 24 hours.
import { client as sql } from '../../store/db';
import { FILTER_SHADOW } from '../config';

interface Row {
  id: number;
  post_title: string | null;
  post_state: string | null;
  comment: string;
}

// The states of a comment that stage 1 judged (rejected, or passed on): as in the training export.
const JUDGED = ['rejected_1', 'pending_2', 'rejected_2', 'ready', 'reported'];

async function waiting(limit: number): Promise<Row[]> {
  return sql<Row[]>`
    SELECT a.id::int AS id, p.title AS post_title, ap.state AS post_state, left(c.body, ${FILTER_SHADOW.clipChars}) AS comment
    FROM analyzable_items a
    JOIN reddit_comments c ON c.id = a.reddit_comment_id
    JOIN reddit_posts p ON p.id = c.post_id
    LEFT JOIN analyzable_items ap ON ap.reddit_post_id = p.id
    WHERE a.kind = 'reddit_comment' AND a.state = ANY(${JUDGED}::text[])
      AND a.enqueued_at > now() - make_interval(hours => ${FILTER_SHADOW.windowHours})
      AND NOT EXISTS (SELECT 1 FROM filter_scores f WHERE f.item_id = a.id AND f.model = ${FILTER_SHADOW.model})
    ORDER BY a.id DESC
    LIMIT ${limit}`;
}

// One request to the endpoint. Throws on anything but a clean answer: the same number of finite scores in [0, 1], from the model we asked for.
export async function scoreRemote(rows: Row[]): Promise<number[]> {
  const res = await fetch(`${FILTER_SHADOW.url.replace(/\/$/, '')}/score`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${FILTER_SHADOW.key}` },
    body: JSON.stringify({
      items: rows.map((r) => ({ post_title: r.post_title, post_state: r.post_state, comment: r.comment })),
    }),
    signal: AbortSignal.timeout(FILTER_SHADOW.timeoutMs),
  });
  if (!res.ok) throw new Error(`filter endpoint answered ${res.status}`);
  const body = (await res.json()) as { model?: unknown; scores?: unknown };
  const scores = body.scores;
  if (body.model !== FILTER_SHADOW.model)
    throw new Error(`filter endpoint is model ${String(body.model)}, expected ${FILTER_SHADOW.model}`);
  if (!Array.isArray(scores) || scores.length !== rows.length)
    throw new Error('filter endpoint answered a different number of scores');
  if (!scores.every((s) => typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= 1))
    throw new Error('filter endpoint answered an unusable score');
  return scores as number[];
}

// One slice: one batch. Returns how many comments were scored (0: nothing to do, or today's quota is used up: the caller waits).
export async function filterShadowOnce(score: (rows: Row[]) => Promise<number[]> = scoreRemote): Promise<number> {
  const [done] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM filter_scores
    WHERE model = ${FILTER_SHADOW.model} AND scored_at > now() - interval '24 hours'`;
  const room = FILTER_SHADOW.perDay - (done?.n ?? 0);
  if (room <= 0) return 0;
  const rows = await waiting(Math.min(FILTER_SHADOW.batch, room));
  if (!rows.length) return 0;
  const scores = await score(rows);
  await sql`
    INSERT INTO filter_scores (item_id, model, score)
    SELECT * FROM unnest(${rows.map((r) => r.id)}::bigint[], ${rows.map(() => FILTER_SHADOW.model)}::text[], ${scores}::double precision[])
    ON CONFLICT DO NOTHING`;
  return rows.length;
}
