import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collectForum, type Source } from '../collect';
import { FORUMS } from '../config';
import type { Store } from '../store';
import { toArticle, toComment } from '../transform';
import type { ForumComment, ForumPost } from '../types';

// Two real link posts and three real comments from LessWrong's GraphQL on 2026-11-19 (text cut to 600 characters): a post with a
// tag, one without, a top-level comment and two replies. The comments are on other posts than these two; the tests move them.
const sample = JSON.parse(readFileSync(new URL('./sample.lesswrong.json', import.meta.url), 'utf8')) as {
  posts: ForumPost[];
  comments: ForumComment[];
};
const now = new Date('2026-11-19T02:00:00Z');
const post = (id: string) => sample.posts.find((p) => p._id === id)!;
const comment = (id: string) => sample.comments.find((c) => c._id === id)!;
const lw = FORUMS[0]!;
const TAGGED = 'qXooyt55SbYjgP8aS'; // tag "AI", links to another page
const PLAIN = 'cZPQsTKDwgtvF8sjt'; // no tag, links to another page
const REPLY = 'Y6DaLBZhvK8YXBaAm';
const TOP = 'gFB7uKwi6niyABHb8';
const REPLY_2 = 'jE4aJ3nNrjv5Cp3PD';
const on = (id: string, postId: string): ForumComment => ({ ...comment(id), postId });

describe('toArticle', () => {
  it('turns a post into a news_articles row: forum page as url, markdown as body, tags kept, no text fetch needed', () => {
    const row = toArticle('lesswrong', { ...post(TAGGED), url: null }, now)!;
    expect(row).toMatchObject({
      origin: 'lesswrong',
      externalId: TAGGED,
      url: `https://www.lesswrong.com/posts/${TAGGED}/${post(TAGGED).pageUrl.split('/').pop()}`,
      lang: 'en',
      textStatus: 'kept',
    });
    expect(row.feedTags).toEqual(['lesswrong', 'forum', 'AI']);
    expect(row.body).toBe(post(TAGGED).contents!.markdown!.trim());
    expect(row.publishedAt.toISOString()).toBe(post(TAGGED).postedAt);
  });

  it('puts the page a link post links to as the last line of the body', () => {
    const row = toArticle('lesswrong', post(PLAIN), now)!;
    expect(row.url).toMatch(new RegExp(`lesswrong\\.com/posts/${PLAIN}`));
    expect(row.body).toMatch(/\n\nLink: https:\/\/netzerep\.substack\.com\//);
  });

  it('tags a post that is also on the Alignment Forum', () => {
    expect(toArticle('lesswrong', { ...post(TAGGED), af: true }, now)!.feedTags).toContain('alignment-forum');
  });

  it("uses the whole markdown, not the forum's plain text cut at 2000 characters, and leaves out images", () => {
    const long = 'word '.repeat(1000);
    const row = toArticle(
      'lesswrong',
      {
        ...post(PLAIN),
        url: null,
        contents: { markdown: `Intro\n\n![](https://x/y.png)\n\n\n\n${long}`, plaintextMainText: long.slice(0, 2000) },
      },
      now,
    )!;
    expect(row.body!.length).toBeGreaterThan(4000);
    expect(row.body).not.toMatch(/!\[/);
    expect(row.body).toMatch(/^Intro\n\nword/);
  });

  it('keeps the LaTeX of a post as it is written', () => {
    const row = toArticle(
      'lesswrong',
      { ...post(PLAIN), url: null, contents: { markdown: 'We set $\\alpha=0.6$.', plaintextMainText: null } },
      now,
    )!;
    expect(row.body).toBe('We set $\\alpha=0.6$.');
  });

  it('drops a draft, and a post with no title', () => {
    expect(toArticle('lesswrong', { ...post(PLAIN), draft: true }, now)).toBeNull();
    expect(toArticle('lesswrong', { ...post(PLAIN), title: ' ' }, now)).toBeNull();
  });

  it('counts a date in the future as now', () => {
    expect(toArticle('lesswrong', { ...post(PLAIN), postedAt: '2026-11-19T02:05:00Z' }, now)!.publishedAt).toEqual(now);
  });
});

describe('toComment', () => {
  it('keeps the parent of a reply and the score, and nothing of a top-level one', () => {
    const reply = toComment(comment(REPLY), 7, now)!;
    expect(reply).toMatchObject({
      externalId: REPLY,
      postId: 7,
      parentExternalId: '9f7QbyMJpi6y4zJtF',
      author: 'Ustice',
    });
    expect(reply.body).toMatch(/^Agreed\. If anything/);
    expect(reply.url).toMatch(new RegExp(`\\?commentId=${REPLY}$`));
    expect(toComment(comment(TOP), 7, now)!.parentExternalId).toBeNull();
  });

  it('drops a deleted or retracted comment, and one with no text', () => {
    const c = comment(REPLY);
    expect(toComment({ ...c, deleted: true }, 7, now)).toBeNull();
    expect(toComment({ ...c, retracted: true }, 7, now)).toBeNull();
    expect(toComment({ ...c, contents: { plaintextMainText: ' ', markdown: null } }, 7, now)).toBeNull();
  });
});

// A fake store and a fake forum, to follow one run from the pages to the rows.
function fakes(forumPosts: ForumPost[], forumComments: ForumComment[], onlyPost?: ForumPost) {
  const posts = new Map<string, number>(); // external id → row id
  const comments = new Set<string>();
  const fetchedOne: string[] = [];
  const source: Source = {
    posts: async () => forumPosts,
    comments: async () => forumComments,
    post: async (_f, id) => {
      fetchedOne.push(id);
      return onlyPost && onlyPost._id === id ? onlyPost : null;
    },
  };
  const store: Store = {
    savePosts: async (rows) => {
      let n = 0;
      for (const r of rows) {
        if (posts.has(r.externalId)) continue;
        posts.set(r.externalId, posts.size + 1);
        n++;
      }
      return n;
    },
    postIds: async (_o, ids) => new Map(ids.filter((i) => posts.has(i)).map((i) => [i, posts.get(i)!])),
    saveComments: async (rows) => {
      let n = 0;
      for (const r of rows) {
        if (comments.has(r.externalId)) continue;
        comments.add(r.externalId);
        n++;
      }
      return n;
    },
  };
  return { source, store, posts, comments, fetchedOne };
}

describe('collectForum', () => {
  it('stores the posts, then the comments of the posts it holds; a comment on a post the forum does not have is skipped', async () => {
    const f = fakes(sample.posts, [on(REPLY, TAGGED), on(TOP, 'gone1'), on(REPLY_2, PLAIN)]);
    const r = await collectForum(lw, f.source, f.store, now);
    expect(r).toEqual({ posts: 2, comments: 2, skipped: 1 });
    expect([...f.comments].sort()).toEqual([REPLY, REPLY_2].sort());
    expect(f.fetchedOne).toEqual(['gone1']);
  });

  it('fetches the post of a comment when it is older than the lookback, and stores both', async () => {
    const older: ForumPost = { ...post(PLAIN), _id: 'old1', title: 'An older post' };
    const f = fakes(sample.posts, [on(REPLY, 'old1')], older);
    const r = await collectForum(lw, f.source, f.store, now);
    expect(r).toEqual({ posts: 3, comments: 1, skipped: 0 });
    expect(f.fetchedOne).toEqual(['old1']);
  });

  it('stores nothing new on a second run', async () => {
    const f = fakes(sample.posts, [on(REPLY, TAGGED)]);
    await collectForum(lw, f.source, f.store, now);
    expect(await collectForum(lw, f.source, f.store, now)).toMatchObject({ posts: 0, comments: 0 });
  });

  it('keeps one row when the forum lists a comment twice', async () => {
    const c = on(REPLY, TAGGED);
    const f = fakes(sample.posts, [c, c]);
    expect((await collectForum(lw, f.source, f.store, now)).comments).toBe(1);
  });
});
