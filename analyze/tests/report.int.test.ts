import { beforeEach, describe, expect, it, vi } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { seedChanThread, seedForumThread, seedQueue } from '../../test/analysis';
import { fake, resetFake } from '../../test/fake-llm';
import { LlmError } from '../lib/llm-error';
import { takeLease } from '../lib/queue';
import { ReportContent } from '../steps/report-schema';
import { reportDue, reportOnce, windowOfDate } from '../steps/report';

vi.mock('../lib/openrouter', () => import('../../test/fake-llm'));

const NOW = new Date('2026-10-08T07:00:00Z');

// n items in state 'ready', with a summary and desks.
async function ready(n: number, scopes: string[] = ['military']): Promise<number[]> {
  const ids = await seedQueue(n, 'ready');
  await sql`UPDATE analyzable_items SET summary = 'Summary of the item', importance = 8, scopes = ${scopes}::text[] WHERE id = ANY(${ids}::bigint[])`;
  return ids;
}
const states = async () =>
  (await sql`SELECT state, count(*)::int AS n FROM analyzable_items GROUP BY state`).reduce<Record<string, number>>(
    (m, r) => ((m[r.state as string] = r.n as number), m),
    {},
  );
const digests = async () => sql`SELECT id::int, date::text, content FROM digests`;

describe('report', () => {
  beforeEach(async () => {
    await resetData();
    resetFake();
  });

  it('stores one valid report and marks the items reported, in one go', async () => {
    await ready(3, ['military']);
    await ready(2, ['ai']);
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'done', items: 5 });
    expect(await states()).toEqual({ reported: 5 });

    const [d] = await digests();
    expect(d!.date).toBe('2026-10-08');
    const content = ReportContent.parse(d!.content); // validates every link too
    expect(content.summary).toBe('The day in brief.');
    expect(content.sections.map((s) => s.desk).sort()).toEqual(['ai', 'military']);
    expect(content.sections[0]!.desk).toBe('military'); // the fake reverses the order it was given: "ai, military" → military first
    expect(Object.keys(content.items)).toHaveLength(5);
    expect(content.top.length).toBeGreaterThan(0);
    // every item points at the digest, and the run is recorded
    expect((await sql`SELECT count(*)::int AS n FROM analyzable_items WHERE report_id = ${d!.id}`)[0]!.n).toBe(5);
    expect((await sql`SELECT pipeline, status FROM runs`)[0]).toMatchObject({ pipeline: 'report', status: 'done' });
    expect(
      Number((await sql`SELECT sum(cost_usd)::float AS c FROM llm_spend WHERE stage = 'report'`)[0]!.c),
    ).toBeGreaterThan(0);
  });

  it('links a Reddit comment to what its post links to, with the comment as the discussion, and a comment under a text post to itself', async () => {
    const [sub] = await sql<{ id: number }[]>`
      INSERT INTO reddit_subreddits (name, tier, status, discovered_via) VALUES ('law', 0, 'active', 'test') RETURNING id::int`;
    const guardian = 'https://www.theguardian.com/technology/2026/oct/14/story';
    const post = async (id: string, url: string) =>
      (
        await sql<{ id: number }[]>`
          INSERT INTO reddit_posts (external_id, url, author, title, body, published_at, subreddit_id, permalink, content_hash)
          VALUES (${id}, ${url}, 'bob', 'A post', '', now(), ${sub!.id}, ${`/r/law/comments/${id}/x/`}, ${`h${id}`}) RETURNING id::int`
      )[0]!.id;
    const comment = async (id: string, postId: number) => {
      const [c] = await sql<{ id: number }[]>`
        INSERT INTO reddit_comments (external_id, url, author, body, published_at, post_id, parent_external_id, content_hash)
        VALUES (${id}, ${`https://www.reddit.com/r/law/comments/p/x/${id}/`}, 'carol', 'A comment', now(), ${postId}, 't3_p', ${`h${id}`})
        RETURNING id::int`;
      const [q] = await sql<{ id: number }[]>`
        INSERT INTO analyzable_items (kind, reddit_comment_id, state, summary, importance, scopes, enqueued_at)
        VALUES ('reddit_comment', ${c!.id}, 'ready', 'Summary of the comment', 8, ${['military']}::text[], now()) RETURNING id::int`;
      return q!.id;
    };
    const underLink = await comment('c1', await post('p1', `${guardian}?utm_source=reddit&referring_host=Reddit`));
    const underText = await comment('c2', await post('p2', 'https://www.reddit.com/r/law/comments/p2/x/'));
    await reportOnce('r1', { now: NOW });
    const items = ReportContent.parse((await digests())[0]!.content).items;
    expect(items[String(underLink)]).toMatchObject({
      url: guardian,
      discussionUrl: 'https://www.reddit.com/r/law/comments/p/x/c1/',
    });
    expect(items[String(underText)]).toMatchObject({
      url: 'https://www.reddit.com/r/law/comments/p/x/c2/',
      discussionUrl: null,
    });
  });

  it('links a Reddit text post and a comment under one to the article their text links to, following a short link', async () => {
    const [sub] = await sql<{ id: number }[]>`
      INSERT INTO reddit_subreddits (name, tier, status, discovered_via) VALUES ('edmonton', 0, 'active', 'test') RETURNING id::int`;
    const permalink = '/r/edmonton/comments/p1/fire/';
    const [post] = await sql<{ id: number }[]>`
      INSERT INTO reddit_posts (external_id, url, author, title, body, published_at, subreddit_id, permalink, content_hash)
      VALUES ('p1', ${`https://www.reddit.com${permalink}`}, 'bob', 'Fire at the base', 'Details: [CTV](https://ctv.test/short) and [the thread](https://www.reddit.com/r/x/comments/9/)', now(), ${sub!.id}, ${permalink}, 'h1') RETURNING id::int`;
    const [comment] = await sql<{ id: number }[]>`
      INSERT INTO reddit_comments (external_id, url, author, body, published_at, post_id, parent_external_id, content_hash)
      VALUES ('c1', 'https://www.reddit.com/r/edmonton/comments/p1/fire/c1/', 'carol', 'More at https://cbc.test/short2.', now(), ${post!.id}, 't3_p1', 'h2') RETURNING id::int`;
    const queue = async (col: 'reddit_post_id' | 'reddit_comment_id', id: number) =>
      (
        await sql<{ id: number }[]>`
          INSERT INTO analyzable_items (kind, ${sql(col)}, state, summary, importance, scopes, enqueued_at)
          VALUES (${col === 'reddit_post_id' ? 'reddit_post' : 'reddit_comment'}, ${id}, 'ready', 'Summary', 8, ${['military']}::text[], now()) RETURNING id::int`
      )[0]!.id;
    const postItem = await queue('reddit_post_id', post!.id);
    const commentItem = await queue('reddit_comment_id', comment!.id);
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === 'https://ctv.test/short')
        return new Response(null, {
          status: 301,
          headers: { location: 'https://www.ctvnews.ca/edmonton/article/fire/?utm_source=reddit' },
        });
      if (url === 'https://cbc.test/short2')
        return new Response(null, { status: 301, headers: { location: 'https://www.cbc.ca/news/fire' } });
      return new Response(null, { status: 404 });
    });
    try {
      await reportOnce('r1', { now: NOW });
    } finally {
      vi.unstubAllGlobals();
    }
    const items = ReportContent.parse((await digests())[0]!.content).items;
    // the post's first link outside Reddit is the short link, followed
    expect(items[String(postItem)]).toMatchObject({
      url: 'https://www.ctvnews.ca/edmonton/article/fire/',
      discussionUrl: `https://www.reddit.com${permalink}`,
    });
    // the comment's link is followed too
    expect(items[String(commentItem)]).toMatchObject({
      url: 'https://www.cbc.ca/news/fire',
      discussionUrl: 'https://www.reddit.com/r/edmonton/comments/p1/fire/c1/',
    });
  });

  it('links a tweet to where the link in its text leads, and keeps its own page when the link cannot be followed', async () => {
    const [acct] = await sql<{ id: number }[]>`
      INSERT INTO twitter_accounts (username, lists, added_via, interval_seconds, next_poll_at) VALUES ('Reuters', ${['news']}, 'test', 900, now()) RETURNING id::int`;
    const tweet = async (id: string, body: string) => {
      const [t] = await sql<{ id: number }[]>`
        INSERT INTO tweets (external_id, url, author, body, published_at, account_id, timeline_username, is_retweet)
        VALUES (${id}, ${`https://x.com/Reuters/status/${id}`}, 'Reuters', ${body}, now(), ${acct!.id}, 'Reuters', false) RETURNING id::int`;
      const [q] = await sql<{ id: number }[]>`
        INSERT INTO analyzable_items (kind, tweet_id, state, summary, importance, scopes, enqueued_at)
        VALUES ('tweet', ${t!.id}, 'ready', 'Summary of the tweet', 8, ${['military']}::text[], now()) RETURNING id::int`;
      return q!.id;
    };
    const linked = await tweet('1', 'Missiles hit Aden https://reut.rs/3VLIx44');
    const dead = await tweet('2', 'Something else https://dead.test/gone');
    const plain = await tweet('3', 'No link in this one');
    vi.stubGlobal('fetch', async (url: string) =>
      url === 'https://reut.rs/3VLIx44'
        ? new Response(null, {
            status: 301,
            headers: { location: 'https://www.reuters.com/world/a/?utm_source=twitter' },
          })
        : new Response(null, { status: 404 }),
    );
    try {
      await reportOnce('r1', { now: NOW });
    } finally {
      vi.unstubAllGlobals();
    }
    const items = ReportContent.parse((await digests())[0]!.content).items;
    expect(items[String(linked)]).toMatchObject({
      url: 'https://www.reuters.com/world/a/',
      discussionUrl: 'https://x.com/Reuters/status/1',
    });
    expect(items[String(dead)]).toMatchObject({ url: 'https://x.com/Reuters/status/2', discussionUrl: null });
    expect(items[String(plain)]).toMatchObject({ url: 'https://x.com/Reuters/status/3', discussionUrl: null });
  });

  it('finds the article a tweet cites and marks the link as found by search, when Brave is set up', async () => {
    const [acct] = await sql<{ id: number }[]>`
      INSERT INTO twitter_accounts (username, lists, added_via, interval_seconds, next_poll_at) VALUES ('Reuters', ${['news']}, 'test', 900, now()) RETURNING id::int`;
    const [t] = await sql<{ id: number }[]>`
      INSERT INTO tweets (external_id, url, author, body, published_at, account_id, timeline_username, is_retweet)
      VALUES ('9', 'https://x.com/Reuters/status/9', 'Reuters', 'Missiles hit Aden', now(), ${acct!.id}, 'Reuters', false) RETURNING id::int`;
    const [q] = await sql<{ id: number }[]>`
      INSERT INTO analyzable_items (kind, tweet_id, state, summary, importance, scopes, enqueued_at)
      VALUES ('tweet', ${t!.id}, 'ready', 'Reuters reported that missiles hit Aden airport.', 8, ${['military']}::text[], now()) RETURNING id::int`;
    process.env.BRAVE_KEY = 'test-key';
    vi.stubGlobal('fetch', async (url: string) =>
      String(url).startsWith('https://api.search.brave.com/')
        ? Response.json({
            web: {
              results: [{ title: 'Missiles hit Aden', url: 'https://www.reuters.com/world/aden/', description: 'x' }],
            },
          })
        : new Response(null, { status: 404 }),
    );
    try {
      await reportOnce('r1', { now: NOW });
    } finally {
      vi.unstubAllGlobals();
      delete process.env.BRAVE_KEY;
    }
    const items = ReportContent.parse((await digests())[0]!.content).items;
    expect(items[String(q!.id)]).toMatchObject({
      url: 'https://www.reuters.com/world/aden/',
      discussionUrl: 'https://x.com/Reuters/status/9',
      urlFoundBy: 'search',
    });
  });

  it('puts 4chan posts in the report, named by their board and titled by their thread, and the report stays valid', async () => {
    // The first version of the report query gave a 4chan item no source: the report failed its own validation and was retried for ever.
    await ready(1, ['military']);
    const t = await seedChanThread({
      board: 'g',
      subject: 'Anthropic weights thread',
      queue: { op: 'ready', replies: 'ready' },
      replies: [{ text: 'It is real, the hash matches the lab’s.' }],
    });
    await sql`UPDATE analyzable_items SET summary = 'An anonymous poster says it is real', importance = 7, scopes = ${['ai']}::text[] WHERE chan_post_id IS NOT NULL`;
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done', items: 3 });
    const content = ReportContent.parse((await digests())[0]!.content); // every item has a source, and every link goes somewhere
    const chan = Object.values(content.items).filter((i) => i.kind === 'chan_post');
    expect(chan).toHaveLength(2);
    expect(chan.every((i) => i.source === '4chan/g' && i.title === 'Anthropic weights thread')).toBe(true);
    expect(chan.map((i) => i.url).sort()).toEqual(
      [
        `https://boards.4chan.org/g/thread/${t.postNos[0]}#p${t.postNos[0]}`,
        `https://boards.4chan.org/g/thread/${t.postNos[0]}#p${t.postNos[1]}`,
      ].sort(),
    );
    expect(await states()).toEqual({ reported: 3 });
  });

  it('puts forum comments in the report, named by their forum, titled by their post, linked to the comment, and the report stays valid', async () => {
    await ready(1, ['military']);
    const t = await seedForumThread({
      origin: 'ea-forum',
      title: 'Does caution survive translation?',
      comments: [{ text: 'The monitor was fooled in 4 of 5 trials, which I think matters.', state: 'ready' }],
    });
    await sql`UPDATE analyzable_items SET summary = 'A commenter says the monitor was fooled', importance = 7, scopes = ${['ai']}::text[] WHERE forum_comment_id IS NOT NULL`;
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done', items: 2 });
    const content = ReportContent.parse((await digests())[0]!.content); // every item has a source, and every link goes somewhere
    const [comment] = Object.values(content.items).filter((i) => i.kind === 'forum_comment');
    expect(comment).toMatchObject({
      source: 'ea-forum',
      title: 'Does caution survive translation?',
      url: `https://forum.test/posts/post1?commentId=c1-0`,
    });
    expect(comment!.publishedAt).toBeTruthy();
    expect(t.commentIds).toHaveLength(1);
    expect(await states()).toEqual({ reported: 2 });
  });

  it('is not due once the day has a report, and a second run has nothing to do', async () => {
    await ready(2);
    expect(await reportDue(NOW)).toBe(true);
    await reportOnce('r1', { now: NOW });
    expect(await reportDue(NOW)).toBe(false);
    expect(await reportDue(new Date('2026-10-09T06:30:00Z'))).toBe(true); // the next day's report
    expect(await reportOnce('r1', { now: NOW })).toEqual({ status: 'nothing' });
  });

  it('waits for items still in stage 1 or 2 that were enqueued before the day ended, but not for ever', async () => {
    await ready(2);
    await seedQueue(1, 'pending_2'); // enqueued now (2026), before the 2030 day below ends
    const day = new Date('2030-10-08T07:00:00Z'); // an hour after the day ended
    expect(await reportDue(day)).toBe(false);
    expect(await reportDue(new Date('2030-10-08T07:59:00Z'))).toBe(false);
    expect(await reportDue(new Date('2030-10-08T08:00:00Z'))).toBe(true); // two hours after the end: goes without it
    await sql`UPDATE analyzable_items SET state = 'ready' WHERE state = 'pending_2'`;
    expect(await reportDue(day)).toBe(true); // nothing in flight any more
  });

  it('items enqueued after the day ended do not hold the report back', async () => {
    await ready(2);
    await seedQueue(1, 'pending_1'); // enqueued now: after the 2020 day below ended
    expect(await reportDue(new Date('2020-10-08T07:00:00Z'))).toBe(true);
  });

  it('a provider failure saves nothing: the items stay ready and the lease is released', async () => {
    await ready(3);
    fake.failures = [new LlmError('OpenRouter 503', 'provider')];
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'failed' });
    expect(await states()).toEqual({ ready: 3 });
    expect(await digests()).toHaveLength(0);
    expect((await sql`SELECT count(*)::int AS n FROM analysis_leases`)[0]!.n).toBe(0);
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done' }); // the next attempt works
  });

  it('the provider failing in the reduce step (after the sections) saves nothing either', async () => {
    await ready(2);
    fake.failures = [null, new LlmError('OpenRouter 503', 'provider')]; // the section answers, the summary fails
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'failed' });
    expect(await states()).toEqual({ ready: 2 });
    expect(await digests()).toHaveLength(0);
  });

  it('an unusable summary gives a report without it', async () => {
    await ready(2);
    fake.failures = [null, new LlmError('Answer did not match report_summary', 'answer')];
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done' });
    const content = ReportContent.parse((await digests())[0]!.content);
    expect(content.summary).toBe('');
    expect(content.top.length).toBeGreaterThan(0); // the default top is the most severe points
  });

  it('the top is every point at 9 or more, however many there are, in the order the model gave', async () => {
    const ids = await ready(9);
    await sql`UPDATE analyzable_items SET importance = 9 WHERE id = ANY(${ids.slice(0, 7)}::bigint[])`;
    fake.sectionPoints = (refs) => refs.map((r) => ({ headline: `Point ${r}`, text: 'T', items: [r] })); // one point per item
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done' });
    const content = ReportContent.parse((await digests())[0]!.content);
    const points = new Map(content.sections.flatMap((s) => s.points).map((p) => [p.id, p]));
    const severity = (id: string) => content.items[points.get(id)!.items[0]!]!.importance;
    expect(content.top).toHaveLength(7); // more than the 6 of a quiet day: the seven points at 9, and neither of the two at 8
    expect(content.top.map(severity)).toEqual([9, 9, 9, 9, 9, 9, 9]);
    const offered = [...points.keys()].filter((id) => severity(id) === 9);
    expect(content.top).toEqual([...offered].reverse()); // the fake answers in reverse: the model's order is kept
  });

  it('on a quiet day the top is the 6 most severe points', async () => {
    const ids = await ready(9);
    await sql`UPDATE analyzable_items SET importance = 9 WHERE id = ${ids[0]!}`;
    await sql`UPDATE analyzable_items SET importance = 6 WHERE id = ANY(${ids.slice(6)}::bigint[])`;
    fake.sectionPoints = (refs) => refs.map((r) => ({ headline: `Point ${r}`, text: 'T', items: [r] }));
    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done' });
    const content = ReportContent.parse((await digests())[0]!.content);
    const points = new Map(content.sections.flatMap((s) => s.points).map((p) => [p.id, p]));
    const severities = content.top.map((id) => content.items[points.get(id)!.items[0]!]!.importance);
    expect([...severities].sort()).toEqual([8, 8, 8, 8, 8, 9]); // the one at 9, the five at 8, none of the three at 6
  });

  it('an unusable answer for a desk falls back to one point per item; the report is still made', async () => {
    await ready(3);
    fake.failures = [new LlmError('Answer did not match report_section', 'answer')];
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'done', items: 3, points: 3 });
    const content = ReportContent.parse((await digests())[0]!.content);
    expect(content.sections[0]!.points).toHaveLength(3);
  });

  it('items the model leaves out are still in the report', async () => {
    await ready(3);
    fake.sectionPoints = (refs) => [{ headline: 'Only one', text: 'T', items: [refs[0]!] }];
    const out = await reportOnce('r1', { now: NOW });
    expect(out).toMatchObject({ status: 'done', items: 3, points: 3 });
    expect(await states()).toEqual({ reported: 3 });
  });

  it('items with no desk go in "other"', async () => {
    await ready(2, []);
    await reportOnce('r1', { now: NOW });
    const content = ReportContent.parse((await digests())[0]!.content);
    expect(content.sections.map((s) => s.desk)).toEqual(['other']);
  });

  it('only one worker makes the report at a time', async () => {
    await ready(2);
    expect(await takeLease('report', 'someone-else', 600)).toBe(true);
    expect(await reportOnce('r1', { now: NOW })).toEqual({ status: 'busy' });
    expect(await states()).toEqual({ ready: 2 });
  });

  it('does not run when the daily cap is spent', async () => {
    await ready(2);
    await sql`INSERT INTO llm_spend (stage, model, cost_usd) VALUES ('stage1', 'm', 20)`;
    expect(await reportOnce('r1', { now: NOW, dailyCapUsd: 20 })).toEqual({ status: 'over-budget' });
  });

  it('a report for a past day: the items published in its window, including ones an earlier report has', async () => {
    const first = await ready(2);
    await reportOnce('r1', { now: NOW }); // the two items are now in digest 1
    const [firstDigest] = await digests();
    const late = await ready(1); // ready, published inside the window below
    const outside = await ready(1); // ready, but published a week earlier: not in that day
    const publish = async (ids: number[], when: string) =>
      sql`UPDATE news_articles SET published_at = ${when}::timestamptz WHERE id IN (SELECT news_article_id FROM analyzable_items WHERE id = ANY(${ids}::bigint[]))`;
    await publish(first, '2026-10-06T12:00:00Z');
    await publish(late, '2026-10-06T20:00:00Z');
    await publish(outside, '2026-09-30T12:00:00Z');

    const window = windowOfDate('2026-10-07'); // 2026-10-06 06:00 -> 2026-10-07 06:00 UTC
    expect(window.date).toBe('2026-10-07');
    const out = await reportOnce('r1', { now: NOW, window });
    expect(out).toMatchObject({ status: 'done', items: 3 });

    const rows = await digests();
    expect(rows).toHaveLength(2);
    const made = ReportContent.parse(rows.find((d) => d.date === '2026-10-07')!.content);
    expect(made.date).toBe('2026-10-07');
    expect(made.window.start).toBe('2026-10-06T06:00:00.000Z');
    expect(Object.keys(made.items)).toHaveLength(3);
    // the two already reported keep their first report; the late one moved on to the new one; the outside one is untouched
    const reportIds = (ids: number[]) =>
      sql`SELECT state, report_id::int AS report_id FROM analyzable_items WHERE id = ANY(${ids}::bigint[]) ORDER BY id`;
    expect((await reportIds(first)).every((r) => r.state === 'reported' && r.report_id === firstDigest!.id)).toBe(true);
    expect((await reportIds(late))[0]).toMatchObject({ state: 'reported' });
    expect((await reportIds(late))[0]!.report_id).not.toBe(firstDigest!.id);
    expect((await reportIds(outside))[0]).toMatchObject({ state: 'ready', report_id: null });
  });

  it('a past day with no items makes no report', async () => {
    await ready(2); // published now
    expect(await reportOnce('r1', { now: NOW, window: windowOfDate('2026-08-01') })).toEqual({ status: 'nothing' });
    expect(await digests()).toHaveLength(0);
  });

  it('takes the items rated 7 or more, and of those rated 6 only the ones stage 1 also scored high; the rest stay ready', async () => {
    const rate = async (importance: number, score1: number) => {
      const [id] = await ready(1);
      await sql`UPDATE analyzable_items SET importance = ${importance}, score_1 = ${score1} WHERE id = ${id!}`;
      return id!;
    };
    const [acct] = await sql<{ id: number }[]>`
      INSERT INTO twitter_accounts (username, lists, added_via, interval_seconds, next_poll_at) VALUES ('Reuters', ${['news']}, 'test', 900, now()) RETURNING id::int`;
    const tweet = async (id: string, score1: number) => {
      const [t] = await sql<{ id: number }[]>`
        INSERT INTO tweets (external_id, url, author, body, published_at, account_id, timeline_username, is_retweet)
        VALUES (${id}, ${`https://x.com/Reuters/status/${id}`}, 'Reuters', 'A tweet', now(), ${acct!.id}, 'Reuters', false) RETURNING id::int`;
      const [q] = await sql<{ id: number }[]>`
        INSERT INTO analyzable_items (kind, tweet_id, state, summary, importance, score_1, scopes, enqueued_at)
        VALUES ('tweet', ${t!.id}, 'ready', 'Summary of the tweet', 6, ${score1}, ${['military']}::text[], now()) RETURNING id::int`;
      return q!.id;
    };
    const seven = await rate(7, 5); // in, whatever stage 1 said
    const sixNews = await rate(6, 7); // a news article rated 6 that stage 1 scored 7: in
    const sixNewsLow = await rate(6, 6); // out
    const sixTweet = await tweet('1', 8); // a tweet needs 8 at stage 1: in
    const sixTweetLow = await tweet('2', 7); // out
    const sixNoDesk = await rate(6, 5); // an item with no desk at all (the Other section) is in at 6
    await sql`UPDATE analyzable_items SET scopes = '{}' WHERE id = ${sixNoDesk}`;
    const sixCountry = await rate(6, 5); // one with only a country has a desk: out
    await sql`UPDATE analyzable_items SET scopes = ${['country:IND']}::text[] WHERE id = ${sixCountry}`;

    expect(await reportOnce('r1', { now: NOW })).toMatchObject({ status: 'done', items: 4 });
    const rows = await sql`SELECT id::int, state FROM analyzable_items`;
    const state = new Map(rows.map((r) => [r.id as number, r.state as string]));
    expect([seven, sixNews, sixTweet, sixNoDesk].map((id) => state.get(id))).toEqual(['reported', 'reported', 'reported', 'reported']);
    expect([sixNewsLow, sixTweetLow, sixCountry].map((id) => state.get(id))).toEqual(['ready', 'ready', 'ready']);
  });

  it('items that are not ready are left alone', async () => {
    await seedQueue(2, 'pending_2');
    await ready(1);
    await reportOnce('r1', { now: NOW });
    expect(await states()).toEqual({ pending_2: 2, reported: 1 });
  });
});
