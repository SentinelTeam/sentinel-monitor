import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { backfillSubreddit, runRedditBackfill } from '../backfill';
import { RedditError } from '../client';
import type { Listing, RedditPost } from '../listing';

const NOW = new Date('2026-10-09T12:00:00Z');
const HOUR = 3_600_000;

// A post made `hoursAgo` hours before NOW.
const post = (id: string, hoursAgo: number, sub = 's'): RedditPost => ({
  id,
  name: `t3_${id}`,
  subreddit: sub,
  title: `Post ${id} about a convoy`,
  selftext: '',
  author: 'someone',
  created_utc: (NOW.getTime() - hoursAgo * HOUR) / 1000,
  permalink: `/r/${sub}/comments/${id}/x/`,
  url: `https://example.com/${id}`,
  score: 10,
  num_comments: 2,
  upvote_ratio: 0.9,
});

// A fake Reddit: serves /r/<name>/new from a list (newest first), 100 per page, with `after` cursors like the real one.
function fakePool(feeds: Record<string, RedditPost[] | Error>, opts: { ceiling?: boolean } = {}) {
  const requests: string[] = [];
  return {
    requests,
    async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
      requests.push(path);
      const name = /^\/r\/([^/]+)\/new$/.exec(path)![1]!;
      const feed = feeds[name];
      if (feed instanceof Error) throw feed;
      const list = feed ?? [];
      const start = params.after ? list.findIndex((p) => p.name === params.after) + 1 : 0;
      // Reddit's own ceiling: the 10th page is a little short (995 items seen in all) and has no `after`
      const atCeiling = opts.ceiling && start >= 900;
      const page = list.slice(start, start + (atCeiling ? 95 : 100));
      const more = !atCeiling && start + 100 < list.length;
      return {
        data: {
          after: more ? page[page.length - 1]!.name : null,
          children: page.map((data) => ({ kind: 't3', data })),
        },
      } as Listing<RedditPost> as T;
    },
  };
}
const feedOf = (n: number, sub = 's') => Array.from({ length: n }, (_, i) => post(`${sub}${i}`, i + 1, sub)); // one an hour, newest first
const cutoffHoursAgo = (h: number) => new Date(NOW.getTime() - h * HOUR);

async function subreddit(name: string): Promise<{ id: number; name: string }> {
  const [r] = await sql<
    { id: number }[]
  >`INSERT INTO reddit_subreddits (name, tier, status, discovered_via) VALUES (${name}, 1, 'active', 'test') RETURNING id::int`;
  return { id: r!.id, name };
}
const count = async () => Number((await sql`SELECT count(*) AS n FROM reddit_posts`)[0]!.n);

describe('backfillSubreddit', () => {
  beforeEach(resetData);

  it('pages back until a post older than the cutoff, keeps only the newer ones, and stops there', async () => {
    const sub = await subreddit('s');
    const pool = fakePool({ s: feedOf(250) });
    const r = await backfillSubreddit(pool, sub, cutoffHoursAgo(150), { now: NOW });
    expect(r).toMatchObject({ pages: 2, seen: 150, saved: 150, truncated: false }); // posts 1..150 hours old; page 2 held the first older one
    expect(pool.requests).toHaveLength(2);
    expect(await count()).toBe(150);
  });

  it('stops at the end of the listing when the subreddit has fewer posts than the cutoff asks for', async () => {
    const sub = await subreddit('s');
    const r = await backfillSubreddit(fakePool({ s: feedOf(60) }), sub, cutoffHoursAgo(1000), { now: NOW });
    expect(r).toMatchObject({ pages: 1, seen: 60, saved: 60, truncated: false });
  });

  it('says so when the page limit is reached before the cutoff (a busy subreddit)', async () => {
    const sub = await subreddit('s');
    const r = await backfillSubreddit(fakePool({ s: feedOf(1500) }), sub, cutoffHoursAgo(5000), {
      maxPages: 3,
      now: NOW,
    });
    expect(r).toMatchObject({ pages: 3, seen: 300, saved: 300, truncated: true });
  });

  it("flags Reddit's own ceiling (about 995 posts, the last page short and without a cursor) as a cut, not as the end", async () => {
    const sub = await subreddit('s');
    const r = await backfillSubreddit(fakePool({ s: feedOf(3000) }, { ceiling: true }), sub, cutoffHoursAgo(5000), {
      now: NOW,
    });
    expect(r).toMatchObject({ pages: 10, seen: 995, truncated: true });
    expect(r.oldest).toBe(new Date(NOW.getTime() - 995 * HOUR).toISOString()); // the 995th post, one an hour: how far it got
  });

  it('is safe to run again: nothing new the second time', async () => {
    const sub = await subreddit('s');
    const pool = fakePool({ s: feedOf(120) });
    await backfillSubreddit(pool, sub, cutoffHoursAgo(1000), { now: NOW });
    const again = await backfillSubreddit(pool, sub, cutoffHoursAgo(1000), { now: NOW });
    expect(again).toMatchObject({ seen: 120, saved: 0 });
    expect(await count()).toBe(120);
  });

  it('a private or banned subreddit (403, 404) is skipped, not a failure', async () => {
    const sub = await subreddit('gone');
    const r = await backfillSubreddit(
      fakePool({ gone: new RedditError(404, '/r/gone/new', 'not found') }),
      sub,
      cutoffHoursAgo(100),
      { now: NOW },
    );
    expect(r.skipped).toContain('404');
    expect(r.error).toBeUndefined();
  });

  it('keeps what it read before an error, and reports the error', async () => {
    const sub = await subreddit('s');
    let calls = 0;
    const flaky = {
      async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
        if (++calls === 2) throw new Error('Reddit 500');
        return fakePool({ s: feedOf(500) }).get<T>(path, params);
      },
    };
    const r = await backfillSubreddit(flaky, sub, cutoffHoursAgo(5000), { now: NOW });
    expect(r.error).toBe('Reddit 500');
    expect(r.saved).toBe(100); // the first page
    expect(r.truncated).toBe(false);
  });

  it('only reads t3 (posts) from a listing', async () => {
    const sub = await subreddit('s');
    const pool = {
      async get<T>(): Promise<T> {
        return {
          data: {
            after: null,
            children: [
              { kind: 't3', data: post('a', 1) },
              { kind: 't1', data: post('b', 1) },
            ],
          },
        } as unknown as T;
      },
    };
    expect((await backfillSubreddit(pool, sub, cutoffHoursAgo(10), { now: NOW })).seen).toBe(1);
  });
});

describe('runRedditBackfill', () => {
  beforeEach(resetData);

  it('does many subreddits, with a summary of what hit the cap, was skipped or failed, and never touches live scheduling', async () => {
    const [a, b, c, d] = [
      await subreddit('quiet'),
      await subreddit('busy'),
      await subreddit('gone'),
      await subreddit('broken'),
    ];
    const before = await sql`SELECT * FROM reddit_subreddits ORDER BY id`;
    const pool = fakePool({
      quiet: feedOf(30, 'quiet'),
      busy: feedOf(400, 'busy'),
      gone: new RedditError(403, '/r/gone/new', 'private'),
      broken: new Error('Reddit 500'),
    });
    const r = await runRedditBackfill({
      pool,
      subs: [a, b, c, d],
      cutoff: cutoffHoursAgo(5000),
      workers: 2,
      maxRpm: 6000,
      maxPages: 2,
    });
    expect(r).toMatchObject({ subreddits: 4, saved: 30 + 200 });
    expect(r.truncated.map((t) => t.name)).toEqual(['busy']);
    expect(r.truncated[0]!.oldest).toBeDefined();
    expect(r.skipped.map((t) => t.name)).toEqual(['gone']);
    expect(r.failed.map((t) => t.name)).toEqual(['broken']);
    expect(await sql`SELECT * FROM reddit_subreddits ORDER BY id`).toEqual(before); // intervals, due times, failure counters: unchanged
  });
});

describe('resuming and stopping', () => {
  beforeEach(resetData);

  it('skips the subreddits an earlier run finished, and reports each one as it completes', async () => {
    const subs = [await subreddit('one'), await subreddit('two'), await subreddit('three')];
    const pool = fakePool({ one: feedOf(10, 'one'), two: feedOf(10, 'two'), three: feedOf(10, 'three') });
    const finished: string[] = [];
    const r = await runRedditBackfill({
      pool,
      subs,
      cutoff: cutoffHoursAgo(1000),
      workers: 1,
      maxRpm: 6000,
      skip: new Set(['one', 'two']),
      onDone: (x) => void finished.push(x.name),
    });
    expect(r).toMatchObject({ alreadyDone: 2, subreddits: 1, saved: 10 });
    expect(finished).toEqual(['three']);
    expect(pool.requests).toEqual(['/r/three/new']); // the skipped ones cost no request
  });

  it('stops taking new subreddits when asked, finishes the one in flight, and says how many were left', async () => {
    const subs = [await subreddit('a'), await subreddit('b'), await subreddit('c')];
    const pool = fakePool({ a: feedOf(5, 'a'), b: feedOf(5, 'b'), c: feedOf(5, 'c') });
    let stop = false;
    const r = await runRedditBackfill({
      pool,
      subs,
      cutoff: cutoffHoursAgo(1000),
      workers: 1,
      maxRpm: 6000,
      onDone: () => void (stop = true),
      shouldStop: () => stop,
    });
    expect(r).toMatchObject({ subreddits: 3, notStarted: 2, saved: 5 });
    expect(await count()).toBe(5); // the first one is complete and stored
  });

  it('does not record a failed subreddit as done, so a resumed run tries it again', async () => {
    const subs = [await subreddit('ok'), await subreddit('bad')];
    const finished: string[] = [];
    await runRedditBackfill({
      pool: fakePool({ ok: feedOf(3, 'ok'), bad: new Error('Reddit 500') }),
      subs,
      cutoff: cutoffHoursAgo(1000),
      workers: 1,
      maxRpm: 6000,
      onDone: (x) => void finished.push(x.name),
    });
    expect(finished).toEqual(['ok']);
  });
});
