// The filter in front of stage 1, live: the rule that says which scored comments stage 1 need not read, and the gate that makes stage 1 wait for the score.
// The scoring itself is analyze/steps/filter-live.ts. Why and the numbers: docs/designs/comment-prefilter.md. Config: COMMENT_FILTER in analyze/config.ts.
import { COMMENT_FILTER, FILTER_SHADOW } from '../config';

export const FILTER_REASON = 'filter-low';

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

// For the claim of stage 1 (analyze/lib/queue.ts): what to compare to hold back unscored comments. gate false: no comment is held back.
export function claimGate(state: string, kind: string) {
  return {
    gate: COMMENT_FILTER.enabled && state === 'pending_1' && kind === 'reddit_comment',
    model: FILTER_SHADOW.model,
    holdMinutes: COMMENT_FILTER.holdMinutes,
  };
}
