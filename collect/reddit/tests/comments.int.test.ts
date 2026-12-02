// The comments job, on a real database and a fake Reddit that serves /r/<name>/comments from a list (newest first).
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { pollComments } from '../jobs/comments';
import type { Listing, RedditComment, RedditPost } from '../listing';
import type { KeyPool } from '../pool';
import type { Claimed } from '../scheduler';

const T0 = 1_800_000_000; // seconds
const post: RedditPost = {
  id: 'p1',
  name: 't3_p1',
  subreddit: 'sub',
  title: 'A post',
  selftext: '',
  author: 'someone',
  created_utc: T0,
  permalink: '/r/sub/comments/p1/',
  url: 'https://example.com/',
  score: 1,
  num_comments: 0,
  upvote_ratio: 1,
};
const comment = (n: number): RedditComment => ({
  id: `c${n}`,
  link_id: 't3_p1',
  parent_id: 't3_p1',
  body: `comment number ${n}`,
  author: 'someone',
  created_utc: T0 + n * 60,
  permalink: `/r/sub/comments/p1/_/c${n}/`,
  score: 1,
});

// Serves the given comments, newest first, and the post when asked for it. Counts the pages of comments asked for.
function fakeReddit(comments: RedditComment[]) {
  const state = { pages: 0 };
  const pool = {
    get: async (path: string) => {
      if (path === '/api/info')
        return { data: { after: null, children: [{ kind: 't3', data: post }] } } satisfies Listing<RedditPost>;
      state.pages++;
      const newestFirst = [...comments].sort((a, b) => b.created_utc - a.created_utc);
      return {
        data: { after: null, children: newestFirst.map((data) => ({ kind: 't1', data })) },
      } satisfies Listing<RedditComment>;
    },
  } as unknown as KeyPool;
  return { pool, state };
}

const newestKept = async (id: number) =>
  (
    await sql<
      { s: number | null }[]
    >`SELECT extract(epoch FROM newest_comment_at)::float8 AS s FROM reddit_subreddits WHERE id = ${id}`
  )[0]!.s;

describe('the comments job', () => {
  let sub: Claimed;
  beforeEach(async () => {
    await resetData();
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO reddit_subreddits (name, discovered_via, status, tier) VALUES ('sub', 'test', 'active', 1) RETURNING id::int`;
    sub = { id: row!.id, name: 'sub', tier: 1, intervalSeconds: 600, consecutiveErrors: 0, kind: 'comments' };
  });

  it('keeps the time of the newest stored comment on the subreddit, and stops at it the next time', async () => {
    expect(await newestKept(sub.id)).toBeNull();
    const first = await pollComments(fakeReddit([comment(1), comment(2)]).pool, sub, new Date());
    expect(first).toMatchObject({ newItems: 2, baseline: true });
    expect(await newestKept(sub.id)).toBe(T0 + 120);

    const second = await pollComments(fakeReddit([comment(1), comment(2), comment(3)]).pool, sub, new Date());
    expect(second).toMatchObject({ newItems: 1, baseline: false, truncated: false });
    expect(await newestKept(sub.id)).toBe(T0 + 180);
  });

  it('works the time out from the comments once when the subreddit has none kept (rows from before the column)', async () => {
    await pollComments(fakeReddit([comment(1), comment(2)]).pool, sub, new Date());
    await sql`UPDATE reddit_subreddits SET newest_comment_at = NULL`;

    const again = await pollComments(fakeReddit([comment(1), comment(2)]).pool, sub, new Date());
    expect(again).toMatchObject({ newItems: 0, baseline: false }); // not taken for a first run
    expect(await newestKept(sub.id)).toBe(T0 + 120);
  });

  it('leaves it empty while the subreddit has no comment', async () => {
    const out = await pollComments(fakeReddit([]).pool, sub, new Date());
    expect(out).toMatchObject({ newItems: 0, baseline: true });
    expect(await newestKept(sub.id)).toBeNull();
  });
});
