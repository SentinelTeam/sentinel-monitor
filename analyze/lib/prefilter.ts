// A rule in front of stage 1 for Reddit comments: a SHORT comment under a post that stage 1 REJECTED is not worth a model call.
// Why and how much it saves: docs/designs/comment-prefilter.md. The post's verdict is known when its comment is judged because posts go first
// (PIPELINE.kindPriority); a post that has no verdict yet does not count as rejected, so its comments are asked as before.
import { client as sql } from '../../store/db';
import { KEY_PREFIX } from '../items';

export const SKIP_REASON = 'post-rejected-short';

export interface PrefilterConfig {
  enabled: boolean;
  maxChars: number; // a comment shorter than this (trimmed) can be skipped
  auditEvery: number; // every n-th comment (queue id) the rule would skip is asked anyway, to measure what the rule loses; 0: none
}

// queueId: the comment's id in analyzable_items. chars: the length of its trimmed text.
export function skipsComment(
  c: { queueId: number; chars: number; postRejected: boolean },
  cfg: PrefilterConfig,
): boolean {
  if (!cfg.enabled || !c.postRejected || c.chars >= cfg.maxChars) return false;
  if (cfg.auditEvery > 0 && c.queueId % cfg.auditEvery === 0) return false;
  return true;
}

// Of these post keys (p<id>), the ones whose post was rejected at stage 1.
export async function rejectedPosts(postKeys: string[]): Promise<Set<string>> {
  const ids = [...new Set(postKeys.filter((k) => k.startsWith(KEY_PREFIX.reddit_post)).map((k) => Number(k.slice(1))))];
  if (!ids.length) return new Set();
  const rows = await sql<{ id: string }[]>`
    SELECT reddit_post_id::text AS id FROM analyzable_items
    WHERE reddit_post_id = ANY(${ids}::bigint[]) AND state = 'rejected_1'`;
  return new Set(rows.map((r) => `${KEY_PREFIX.reddit_post}${r.id}`));
}
