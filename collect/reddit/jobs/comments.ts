// Comments job: page back through /r/<sub>/comments until a comment we already have.
// Comments on posts we never stored bring their posts along, 100 per /api/info request.
import { client as sql } from '../../../store/db';
import { chunk } from '../../_shared/util';
import type { Listing, RedditComment, RedditPost } from '../listing';
import type { KeyPool } from '../pool';
import { postIds, saveComments, savePosts } from '../store';
import type { Claimed, JobResult } from '../scheduler';

const MAX_PAGES = 5;

export async function pollComments(pool: KeyPool, sub: Claimed, now: Date): Promise<JobResult> {
  // The newest comment we have of this subreddit, kept on its row (newest_comment_at). While that is empty (a subreddit polled before the
  // column existed, or one with no comment yet) it is worked out from the comments, which reads every comment of the subreddit: once, then stored below.
  // Milliseconds, not a Date: drizzle's driver leaves raw timestamps as text on this client.
  const [kept] = await sql<{ newest: number | null }[]>`
    SELECT (extract(epoch FROM newest_comment_at) * 1000)::float8 AS newest FROM reddit_subreddits WHERE id = ${sub.id}`;
  let newest = kept?.newest ?? null;
  if (newest === null) {
    const [row] = await sql<{ newest: number | null }[]>`
      SELECT (extract(epoch FROM max(c.published_at)) * 1000)::float8 AS newest
      FROM reddit_comments c JOIN reddit_posts p ON p.id = c.post_id
      WHERE p.subreddit_id = ${sub.id}`;
    newest = row?.newest ?? null;
  }
  const maxPages = newest === null ? 1 : MAX_PAGES;

  const seen: RedditComment[] = [];
  let after: string | undefined;
  let pages = 0;
  let reachedKnown = false;
  while (pages < maxPages) {
    const listing = await pool.get<Listing<RedditComment>>(`/r/${sub.name}/comments`, { limit: 100, after });
    pages++;
    const comments = listing.data.children.filter((c) => c.kind === 't1').map((c) => c.data);
    seen.push(...comments);
    if (newest !== null && comments.some((c) => c.created_utc * 1000 <= newest)) {
      reachedKnown = true;
      break;
    }
    after = listing.data.after ?? undefined;
    if (!after || comments.length < 100) break;
  }

  // Posts these comments belong to: the ones we have, then fetch the rest.
  const ids = await postIds(seen.map((c) => c.link_id.slice(3)));
  const missing = [...new Set(seen.map((c) => c.link_id.slice(3)))].filter((id) => !ids.has(id));
  let infoRequests = 0;
  for (const batch of chunk(missing, 100)) {
    const info = await pool.get<Listing<RedditPost>>('/api/info', { id: batch.map((id) => `t3_${id}`).join(',') });
    infoRequests++;
    const posts = info.data.children.filter((c) => c.kind === 't3').map((c) => c.data);
    const saved = await savePosts(posts, sub.id, now);
    for (const [k, v] of saved.ids) ids.set(k, v);
  }

  const inserted = await saveComments(seen, ids, now);
  // The newest comment now stored: what we had, or the newest of those just saved (a comment whose post could not be fetched is not saved).
  const saved = seen.filter((c) => ids.has(c.link_id.slice(3))).map((c) => c.created_utc * 1000);
  const newestNow = Math.max(newest ?? -Infinity, ...saved);
  if (Number.isFinite(newestNow) && newestNow !== (kept?.newest ?? null))
    await sql`UPDATE reddit_subreddits SET newest_comment_at = to_timestamp(${newestNow / 1000}::double precision) WHERE id = ${sub.id}`;
  return {
    newItems: inserted,
    requests: pages + infoRequests,
    truncated: newest !== null && !reachedKnown && pages === maxPages,
    baseline: newest === null,
    detail: `${pages} page${pages === 1 ? '' : 's'}${missing.length ? ` · +${missing.length} posts fetched` : ''}`,
  };
}
