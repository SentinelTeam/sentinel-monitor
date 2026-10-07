// The parts of Reddit's JSON we read, and how they become rows.
import type { redditComments, redditPosts } from '../../store/schema';
import { sha256 } from '../_shared/util';

export interface Listing<T> {
  data: { after: string | null; children: { kind: string; data: T }[] };
}

export interface RedditPost {
  id: string; // without the t3_ prefix
  name: string; // t3_<id>
  subreddit: string;
  title: string;
  selftext: string;
  author: string;
  created_utc: number;
  permalink: string;
  url: string;
  score: number;
  num_comments: number;
  upvote_ratio: number;
}

export interface RedditComment {
  id: string; // without the t1_ prefix
  link_id: string; // t3_<post id>
  parent_id: string; // t3_<post id> or t1_<comment id>
  body: string;
  author: string;
  created_utc: number;
  permalink: string;
  score: number;
}

const REDDIT = 'https://www.reddit.com';

// Reddit uses "[deleted]" for authors that are gone; store that as no author.
const authorOf = (author: string) => (author && author !== '[deleted]' ? author : null);

export const postHash = (p: RedditPost) => sha256(`${p.title}\n${p.selftext ?? ''}`);
export const commentHash = (c: RedditComment) => sha256(c.body ?? '');

export function toPostRow(p: RedditPost, subredditId: number, now: Date): typeof redditPosts.$inferInsert {
  return {
    externalId: p.id,
    subredditId,
    title: p.title,
    body: p.selftext || null,
    author: authorOf(p.author),
    url: p.url || `${REDDIT}${p.permalink}`,
    permalink: `${REDDIT}${p.permalink}`,
    contentHash: postHash(p),
    publishedAt: new Date(p.created_utc * 1000),
    collectedAt: now,
  };
}

export function toCommentRow(c: RedditComment, postId: number, now: Date): typeof redditComments.$inferInsert {
  return {
    externalId: c.id,
    postId,
    parentExternalId: c.parent_id,
    body: c.body,
    author: authorOf(c.author),
    url: `${REDDIT}${c.permalink}`,
    contentHash: commentHash(c),
    publishedAt: new Date(c.created_utc * 1000),
    collectedAt: now,
  };
}
