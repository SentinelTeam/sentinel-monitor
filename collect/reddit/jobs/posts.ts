// Posts job: page back through /r/<sub>/new until a post we already have, store what's new.
import { client as sql } from '../../../store/db';
import type { Listing, RedditPost } from '../listing';
import type { KeyPool } from '../pool';
import { savePosts } from '../store';
import type { Claimed, JobResult } from '../scheduler';

const MAX_PAGES = 5;

export async function pollPosts(pool: KeyPool, sub: Claimed, now: Date): Promise<JobResult> {
  // Milliseconds, not a Date: drizzle's driver leaves raw timestamps as text on this client.
  const [row] = await sql<{ newest: number | null }[]>`
    SELECT (extract(epoch FROM max(published_at)) * 1000)::float8 AS newest
    FROM reddit_posts WHERE subreddit_id = ${sub.id}`;
  const newest = row?.newest ?? null;
  // First poll of a subreddit: one page as a baseline, not a backfill.
  const maxPages = newest === null ? 1 : MAX_PAGES;

  const seen: RedditPost[] = [];
  let after: string | undefined;
  let pages = 0;
  let reachedKnown = false;
  while (pages < maxPages) {
    const listing = await pool.get<Listing<RedditPost>>(`/r/${sub.name}/new`, { limit: 100, after });
    pages++;
    const posts = listing.data.children.filter((c) => c.kind === 't3').map((c) => c.data);
    seen.push(...posts);
    if (newest !== null && posts.some((p) => p.created_utc * 1000 <= newest)) {
      reachedKnown = true;
      break;
    }
    after = listing.data.after ?? undefined;
    if (!after || posts.length < 100) break;
  }

  const { inserted } = await savePosts(seen, sub.id, now);
  return {
    newItems: inserted,
    requests: pages,
    truncated: newest !== null && !reachedKnown && pages === maxPages,
    baseline: newest === null,
    detail: `${pages} page${pages === 1 ? '' : 's'}`,
  };
}
