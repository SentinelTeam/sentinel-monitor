// Turn a forum's post or comment into a row. Pure: no network and no database.
import { plainText } from '../_shared/util';
import type { NewsArticleInsert, ForumCommentInsert } from '../../store/schema';
import type { ForumComment, ForumContents, ForumPost } from './types';

// The text of a post or comment: its markdown, without the images (a link to a picture says nothing to a reader of text).
function textOf(contents: ForumContents | null): string {
  const text = contents?.markdown?.trim() || contents?.plaintextMainText?.trim() || '';
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// A time in the future (a clock off by a minute) counts as now.
function publishedAt(iso: string, fetchedAt: Date): Date | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return t > fetchedAt ? fetchedAt : t;
}

// Null on a draft, or a post without id, title or date. The url is the forum's page: the discussion is the item. On a link post
// the page it links to is kept as a last line of the body, so the analysis sees it.
export function toArticle(origin: string, post: ForumPost, fetchedAt: Date): NewsArticleInsert | null {
  const title = plainText(post.title ?? '');
  const published = publishedAt(post.postedAt, fetchedAt);
  if (!post._id || !title || !published || post.draft) return null;

  const text = textOf(post.contents);
  const body = [text, post.url ? `Link: ${post.url}` : ''].filter(Boolean).join('\n\n');
  const tags = [origin, 'forum', ...(post.af ? ['alignment-forum'] : []), ...(post.tags ?? []).map((t) => t.name)];
  return {
    origin,
    externalId: post._id,
    url: post.pageUrl,
    title,
    body: body || null,
    author: post.user?.displayName ?? null,
    lang: 'en',
    feedTags: [...new Set(tags)],
    publishedAt: published,
    collectedAt: fetchedAt,
    // We hold the post's own text, so the article text service has nothing to fetch.
    textStatus: 'kept',
    textReadyAt: fetchedAt,
  };
}

// Null on a deleted or retracted comment, one with no text, or one with no id or post. `postId` is the row id of its post.
export function toComment(comment: ForumComment, postId: number, fetchedAt: Date): ForumCommentInsert | null {
  const published = publishedAt(comment.postedAt, fetchedAt);
  const body = textOf(comment.contents);
  if (!comment._id || !published || !body || comment.deleted || comment.retracted) return null;
  return {
    externalId: comment._id,
    url: comment.pageUrl,
    author: comment.user?.displayName ?? null,
    body,
    publishedAt: published,
    collectedAt: fetchedAt,
    postId,
    parentExternalId: comment.parentCommentId ?? null,
    score: comment.baseScore ?? null,
  };
}
