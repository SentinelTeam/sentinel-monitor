// One run over one forum: the posts of the lookback, then the comments of the lookback.
// The network and the database come in as arguments, so the run is tested with fakes.
import { FORUMS_CONFIG, type Forum } from './config';
import { fetchComments, fetchPost, fetchPosts } from './fetch';
import type { Store } from './store';
import { toArticle, toComment } from './transform';
import type { ForumComment, ForumPost } from './types';

export interface Source {
  posts(forum: Forum, since: Date): Promise<ForumPost[]>;
  comments(forum: Forum, since: Date): Promise<ForumComment[]>;
  post(forum: Forum, id: string): Promise<ForumPost | null>;
}

export const netSource: Source = { posts: fetchPosts, comments: fetchComments, post: fetchPost };

export interface RunResult {
  posts: number; // new
  comments: number; // new
  skipped: number; // comments dropped: deleted, empty, or on a post the forum no longer has
}

export async function collectForum(forum: Forum, source: Source, store: Store, now: Date): Promise<RunResult> {
  const since = new Date(now.getTime() - FORUMS_CONFIG.lookbackHours * 3_600_000);

  const posts = await source.posts(forum, since);
  const postRows = posts.map((p) => toArticle(forum.origin, p, now)).filter((r) => r !== null);
  let newPosts = await store.savePosts(postRows);

  const comments = await source.comments(forum, since);
  let ids = await store.postIds(
    forum.origin,
    comments.map((c) => c.postId ?? ''),
  );

  // A comment on a post older than the lookback: fetch that post, so the comment has its thread (and the analysis its context).
  const missing = [...new Set(comments.map((c) => c.postId).filter((id): id is string => !!id && !ids.has(id)))];
  const late: NonNullable<ReturnType<typeof toArticle>>[] = [];
  for (const id of missing) {
    const post = await source.post(forum, id);
    const row = post && toArticle(forum.origin, post, now);
    if (row) late.push(row);
  }
  if (late.length) {
    newPosts += await store.savePosts(late);
    ids = await store.postIds(
      forum.origin,
      comments.map((c) => c.postId ?? ''),
    );
  }

  const rows = [];
  let skipped = 0;
  for (const c of comments) {
    const postId = c.postId ? ids.get(c.postId) : undefined;
    const row = postId === undefined ? null : toComment(c, postId, now);
    if (row) rows.push(row);
    else skipped++;
  }
  // The same comment can show up twice when the forum's order shifts between two pages.
  const unique = [...new Map(rows.map((r) => [r.externalId, r])).values()];
  const newComments = await store.saveComments(unique);
  return { posts: newPosts, comments: newComments, skipped };
}
