// The filter in front of stage 1, live: scores Reddit comments with sentinel_v2 (Modal) and says which ones stage 1 need not read.
// Why and the numbers: docs/designs/comment-prefilter.md. Config: COMMENT_FILTER in analyze/config.ts.
//   judged post only   the model reads the post's verdict as part of its input, and it was trained and measured with a verdict present. A comment whose
//                      post has none yet (or is still waiting) is not scored: it is asked, as before.
//   fail open          any error (endpoint down, slow, odd answer, the database) throws out of filterComments; the caller asks every comment.
//   audit              every auditEvery-th comment (queue id) that would be skipped is asked anyway; it keeps its score, so the loss can be measured.
//   scores kept        every score is saved in filter_scores (also for the skipped ones), the same table and model as the shadow worker.
import { client as sql } from '../../store/db';
import { COMMENT_FILTER, FILTER_SHADOW } from '../config';
import { KEY_PREFIX, type Item } from '../items';
import { scoreRemote } from '../steps/filter-shadow';

export const FILTER_REASON = 'filter-low';

// The post states that mean "stage 1 has judged it" (as in analyze/steps/filter-shadow.ts).
const JUDGED = ['rejected_1', 'pending_2', 'rejected_2', 'ready', 'reported'];

// Replaceable in tests.
export const endpoint = { score: scoreRemote };

export interface FilterConfig {
  cut: number;
  auditEvery: number;
}

// True when a comment with this score is skipped: below the cut, and not one of the audit sample.
export function dropsComment(c: { queueId: number; score: number }, cfg: FilterConfig): boolean {
  if (!(c.score < cfg.cut)) return false;
  if (cfg.auditEvery > 0 && c.queueId % cfg.auditEvery === 0) return false;
  return true;
}

// The state of each of these posts (p<id> keys), for the ones stage 1 has judged.
async function judgedPostStates(postKeys: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(postKeys.filter((k) => k.startsWith(KEY_PREFIX.reddit_post)).map((k) => Number(k.slice(1))))];
  if (!ids.length) return new Map();
  const rows = await sql<{ id: string; state: string }[]>`
    SELECT reddit_post_id::text AS id, state FROM analyzable_items
    WHERE reddit_post_id = ANY(${ids}::bigint[]) AND state = ANY(${JUDGED}::text[])`;
  return new Map(rows.map((r) => [`${KEY_PREFIX.reddit_post}${r.id}`, r.state]));
}

// Of these comments (claimed, with their queue ids), the ones to skip. Throws on any failure: the caller then asks all of them.
export async function filterComments(
  items: Item[],
  queueIdOf: Map<number, number>,
  cfg: FilterConfig = COMMENT_FILTER,
): Promise<{ skip: Item[]; scored: number }> {
  const states = await judgedPostStates(items.flatMap((i) => (i.postKey ? [i.postKey] : [])));
  const todo = items.filter((i) => i.postKey && states.has(i.postKey));
  if (!todo.length) return { skip: [], scored: 0 };
  const scores = await endpoint.score(
    todo.map((i) => ({
      id: queueIdOf.get(i.id)!,
      post_title: i.postTitle ?? null,
      post_state: states.get(i.postKey!)!,
      comment: i.text.slice(0, FILTER_SHADOW.clipChars),
    })),
  );
  const queueIds = todo.map((i) => queueIdOf.get(i.id)!);
  await sql`
    INSERT INTO filter_scores (item_id, model, score)
    SELECT * FROM unnest(${queueIds}::bigint[], ${queueIds.map(() => FILTER_SHADOW.model)}::text[], ${scores}::double precision[])
    ON CONFLICT DO NOTHING`;
  const skip = todo.filter((_, n) => dropsComment({ queueId: queueIds[n]!, score: scores[n]! }, cfg));
  return { skip, scored: todo.length };
}
