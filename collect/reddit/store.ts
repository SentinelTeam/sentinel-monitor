// Writes for the Reddit jobs. Every write is safe to repeat.
import { inArray, sql } from 'drizzle-orm';
import { db } from '../../store/db';
import { redditCommentSnapshots, redditComments, redditPostSnapshots, redditPosts } from '../../store/schema';
import { chunk } from '../_shared/util';
import { commentHash, postHash, toCommentRow, toPostRow, type RedditComment, type RedditPost } from './listing';

// Store posts and a snapshot of each one. Returns how many posts were new,
// and the database id of every post by its Reddit id.
export async function savePosts(
  posts: RedditPost[],
  subredditId: number,
  now: Date,
): Promise<{ inserted: number; ids: Map<string, number> }> {
  if (posts.length === 0) return { inserted: 0, ids: new Map() };
  let inserted = 0;
  for (const batch of chunk(posts, 500)) {
    const rows = await db
      .insert(redditPosts)
      .values(batch.map((p) => toPostRow(p, subredditId, now)))
      // An edited post keeps its row; its title, body and hash follow the latest version.
      .onConflictDoUpdate({
        target: redditPosts.externalId,
        set: { title: sql`excluded.title`, body: sql`excluded.body`, contentHash: sql`excluded.content_hash` },
        setWhere: sql`${redditPosts.contentHash} <> excluded.content_hash`,
      })
      .returning({ isNew: sql<boolean>`xmax = 0` });
    inserted += rows.filter((r) => r.isNew).length;
  }

  const ids = await postIds(posts.map((p) => p.id));
  const snapshots = posts
    .filter((p) => ids.has(p.id))
    .map((p) => ({
      postId: ids.get(p.id)!,
      observedAt: now,
      score: p.score,
      numComments: p.num_comments,
      upvoteRatio: p.upvote_ratio,
      contentHash: postHash(p),
    }));
  for (const batch of chunk(snapshots, 1_000)) {
    await db.insert(redditPostSnapshots).values(batch).onConflictDoNothing();
  }
  return { inserted, ids };
}

export async function postIds(externalIds: string[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const batch of chunk([...new Set(externalIds)], 1_000)) {
    const rows = await db
      .select({ id: redditPosts.id, externalId: redditPosts.externalId })
      .from(redditPosts)
      .where(inArray(redditPosts.externalId, batch));
    for (const r of rows) ids.set(r.externalId, r.id);
  }
  return ids;
}

// Store comments (their posts must already be stored) and a snapshot of each. Returns how many were new.
export async function saveComments(
  comments: RedditComment[],
  postIdOf: Map<string, number>,
  now: Date,
): Promise<number> {
  const storable = comments.filter((c) => postIdOf.has(c.link_id.slice(3)));
  if (storable.length === 0) return 0;
  let inserted = 0;
  for (const batch of chunk(storable, 500)) {
    const rows = await db
      .insert(redditComments)
      .values(batch.map((c) => toCommentRow(c, postIdOf.get(c.link_id.slice(3))!, now)))
      .onConflictDoNothing({ target: redditComments.externalId })
      .returning({ id: redditComments.id });
    inserted += rows.length;
  }

  const ids = new Map<string, number>();
  for (const batch of chunk(
    storable.map((c) => c.id),
    1_000,
  )) {
    const rows = await db
      .select({ id: redditComments.id, externalId: redditComments.externalId })
      .from(redditComments)
      .where(inArray(redditComments.externalId, batch));
    for (const r of rows) ids.set(r.externalId, r.id);
  }
  const snapshots = storable
    .filter((c) => ids.has(c.id))
    .map((c) => ({ commentId: ids.get(c.id)!, observedAt: now, score: c.score, contentHash: commentHash(c) }));
  for (const batch of chunk(snapshots, 1_000)) {
    await db.insert(redditCommentSnapshots).values(batch).onConflictDoNothing();
  }
  return inserted;
}
