// The requests to a forum's GraphQL endpoint. They return the raw data and throw on a failure.
import { FORUMS_CONFIG } from './config';
import type { Forum } from './config';
import type { ForumComment, ForumPost } from './types';

const POST_FIELDS = `_id title postedAt pageUrl url draft af user { displayName slug } tags { name } contents { markdown plaintextMainText }`;
const COMMENT_FIELDS = `_id postId parentCommentId postedAt baseScore deleted retracted pageUrl user { displayName slug } contents { markdown plaintextMainText }`;

interface GraphqlAnswer<T> {
  data?: T | null;
  errors?: { message: string; extensions?: { code?: string } }[];
}

async function query<T>(forum: Forum, text: string): Promise<GraphqlAnswer<T>> {
  const res = await fetch(forum.graphql, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: text }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`${forum.origin}: HTTP ${res.status}`);
  return (await res.json()) as GraphqlAnswer<T>;
}

const pause = () => new Promise((r) => setTimeout(r, FORUMS_CONFIG.pauseMs));

// Pages of `view` (newest first) until one reaches an item older than `since`. `read` pulls the items out of one answer.
async function pageBack<T extends { postedAt: string }>(
  forum: Forum,
  field: 'posts' | 'comments',
  view: string,
  fields: string,
  pageSize: number,
  since: Date,
): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < FORUMS_CONFIG.maxPages; page++) {
    const text = `{ ${field}(input:{terms:{view:"${view}", limit:${pageSize}, offset:${page * pageSize}}}) { results { ${fields} } } }`;
    const answer = await query<Record<string, { results: T[] }>>(forum, text);
    const results = answer.data?.[field]?.results;
    if (answer.errors?.length || !Array.isArray(results)) {
      throw new Error(`${forum.origin} ${field}: ${answer.errors?.[0]?.message ?? 'no results in the answer'}`);
    }
    out.push(...results);
    // Newest first, so a page with an item older than `since` is the last one we need. A short page is the end of the forum.
    if (results.length < pageSize || results.some((r) => new Date(r.postedAt) < since)) break;
    await pause();
  }
  return out;
}

export const fetchPosts = (forum: Forum, since: Date) =>
  pageBack<ForumPost>(forum, 'posts', 'new', POST_FIELDS, FORUMS_CONFIG.postPageSize, since);

export const fetchComments = (forum: Forum, since: Date) =>
  pageBack<ForumComment>(forum, 'comments', 'recentComments', COMMENT_FIELDS, FORUMS_CONFIG.commentPageSize, since);

// One post by id. Null when the forum does not have it (a comment on an Alignment Forum-only or deleted post): not an error.
export async function fetchPost(forum: Forum, id: string): Promise<ForumPost | null> {
  if (!/^[A-Za-z0-9]+$/.test(id)) return null; // goes into the query text: only the forum's own ids
  const answer = await query<{ post: { result: ForumPost | null } | null }>(
    forum,
    `{ post(input:{selector:{_id:"${id}"}}) { result { ${POST_FIELDS} } } }`,
  );
  const result = answer.data?.post?.result;
  if (result) return result;
  const code = answer.errors?.[0]?.extensions?.code;
  if (answer.errors?.length && code !== 'BAD_USER_INPUT')
    throw new Error(`${forum.origin} post ${id}: ${answer.errors[0]?.message}`);
  return null;
}
