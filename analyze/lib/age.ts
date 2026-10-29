// How old a Reddit comment may be (PIPELINE.commentMaxAgeHours). Pure, and in a file of its own because items.ts uses it too (prefilter.ts imports items.ts).
export const STALE_REASON = 'stale-comment';

// True when the comment was published more than `maxHours` before `now`. 0 (or less): no limit.
export function isStaleComment(publishedAt: Date, now: Date, maxHours: number): boolean {
  return maxHours > 0 && now.getTime() - publishedAt.getTime() > maxHours * 3_600_000;
}
