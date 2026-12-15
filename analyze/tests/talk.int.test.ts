// Searching what people wrote (raw posts nobody reviewed) and reading a thread, on a real database: Reddit, tweets and 4chan.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { bounded, forgetSubreddits, readThread, searchTalk, wordsIn, wordsNeeded } from '../lib/find-talk';

beforeEach(async () => {
  await resetData();
  forgetSubreddits(); // the ids of the subreddits of a topic are kept for a while: not between tests
});

async function subreddit(name: string, scopes: string[] = ['ai']): Promise<number> {
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO reddit_subreddits (name, tier, scopes, status, discovered_via) VALUES (${name}, 1, ${scopes}, 'active', 'test') RETURNING id::int`;
  return r!.id;
}

async function post(subId: number, title: string, body: string, daysAgo = 0): Promise<number> {
  const id = Math.random().toString(36).slice(2);
  const [p] = await sql<{ id: number }[]>`
    INSERT INTO reddit_posts (external_id, url, author, body, published_at, subreddit_id, title, permalink, content_hash)
    VALUES (${id}, ${`https://example.org/${id}`}, 'poster', ${body}, now() - make_interval(days => ${daysAgo}), ${subId}, ${title}, ${`/r/x/comments/${id}/`}, 'h')
    RETURNING id::int`;
  return p!.id;
}

async function comment(postId: number, body: string, score: number | null, hoursAgo = 1): Promise<number> {
  const id = Math.random().toString(36).slice(2);
  const [c] = await sql<{ id: number }[]>`
    INSERT INTO reddit_comments (external_id, url, author, body, published_at, post_id, parent_external_id, content_hash)
    VALUES (${id}, NULL, 'commenter', ${body}, now() - make_interval(hours => ${hoursAgo}), ${postId}, ${`t3_${postId}`}, 'h') RETURNING id::int`;
  if (score !== null)
    await sql`INSERT INTO reddit_comment_snapshots (comment_id, observed_at, score, content_hash) VALUES (${c!.id}, now(), ${score}, 'h')`;
  return c!.id;
}

// A post that stage 2 kept: it is in search_items already, so not "unreviewed".
async function keep(kind: 'reddit_post' | 'tweet' | 'chan_post', id: number) {
  const column = { reddit_post: 'reddit_post_id', tweet: 'tweet_id', chan_post: 'chan_post_id' }[kind];
  await sql.unsafe(
    `INSERT INTO analyzable_items (kind, ${column}, state, summary, importance) VALUES ('${kind}', ${id}, 'ready', 'a summary', 7)`,
  );
}

async function account(username = 'acct'): Promise<number> {
  const [a] = await sql<{ id: number }[]>`
    INSERT INTO twitter_accounts (username, tier, status, added_via, interval_seconds, next_poll_at)
    VALUES (${username}, 1, 'active', 'test', 600, now()) RETURNING id::int`;
  return a!.id;
}

async function tweet(
  accountId: number,
  externalId: string,
  body: string,
  over: { replyTo?: string; retweet?: boolean; user?: string } = {},
) {
  const [t] = await sql<{ id: number }[]>`
    INSERT INTO tweets (external_id, url, author, body, published_at, account_id, timeline_username, is_retweet, in_reply_to_external_id)
    VALUES (${externalId}, ${`https://x.com/a/status/${externalId}`}, ${over.user ?? 'acct'}, ${body}, now() - interval '1 hour', ${accountId},
            ${over.user ?? 'acct'}, ${over.retweet ?? false}, ${over.replyTo ?? null}) RETURNING id::int`;
  return t!.id;
}

async function chan(
  board: string,
  thread: number,
  no: number,
  body: string,
  subject: string | null = null,
): Promise<number> {
  const [c] = await sql<{ id: number }[]>`
    INSERT INTO chan_posts (external_id, url, author, body, published_at, board, thread_no, post_no, is_op, thread_subject)
    VALUES (${`${board}/${no}`}, ${`https://boards.4chan.org/${board}/thread/${thread}#p${no}`}, NULL, ${body}, now() - interval '2 hours', ${board},
            ${thread}, ${no}, ${no === thread}, ${subject}) RETURNING id::int`;
  return c!.id;
}

describe('searchTalk', () => {
  it('finds posts of the three sources by words, best match first, and leaves out those stage 2 kept', async () => {
    const ai = await subreddit('singularity', ['ai']);
    const kept = await post(ai, 'METR report on agents', 'long tasks doubling');
    await keep('reddit_post', kept);
    await post(ai, 'METR report: is the task length metric real?', 'doubts about the METR report and its task length');
    const a = await account();
    await tweet(a, '1001', 'The METR report on task length is overhyped');
    await tweet(a, '1002', 'the METR report on task length', { retweet: true }); // retweets are not searched
    await chan('g', 500, 500, 'metr report task length thread', 'AI general');
    await post(ai, 'Cooking pasta', 'nothing to do with it');

    const seen: unknown[] = [];
    const found = await searchTalk('METR report task length', { days: 7 }, (d) => void seen.push(d));
    expect(found.map((t) => t.kind).sort()).toEqual(['chan_post', 'reddit_post', 'tweet']);
    expect(found.find((t) => t.kind === 'reddit_post')!.source).toBe('r/singularity');
    expect(found.find((t) => t.kind === 'tweet')!.source).toBe('@acct');
    expect(found.find((t) => t.kind === 'chan_post')!.source).toBe('4chan/g');
    expect(seen).toMatchObject([{ terms: ['metr', 'report', 'task', 'length'], returned: 3 }]);
  });

  it('a scope limits it to the subreddits of that topic (and so to Reddit); a source limits it to one source', async () => {
    const ai = await subreddit('singularity', ['ai']);
    const other = await subreddit('news', ['military']);
    await post(ai, 'METR report discussion', 'about task length');
    await post(other, 'METR report discussion', 'about task length');
    await tweet(await account(), '1', 'METR report about task length');

    const scoped = await searchTalk('METR report task length', { days: 7, scope: 'ai' });
    expect(scoped.map((t) => t.source)).toEqual(['r/singularity']);
    const tweets = await searchTalk('METR report task length', { days: 7, source: 'twitter' });
    expect(tweets.map((t) => t.kind)).toEqual(['tweet']);
  });

  it('a post needs two of the words, so one common word does not bring in everything; the window applies', async () => {
    const r = await subreddit('x');
    await post(r, 'The report', 'only one of the words');
    await post(r, 'METR report', 'both words are here');
    await post(r, 'METR report old', 'both words but old', 20);
    const found = await searchTalk('METR report length', { days: 7 });
    expect(found.map((t) => t.title)).toEqual(['METR report']);
  });

  it('a long query needs most of its words, and the posts with the most of them come first', async () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(wordsNeeded)).toEqual([1, 1, 2, 3, 3, 4, 5]);
    // A word counts when it begins a word of the post, not when it is inside one.
    expect(wordsIn(['unit', 'missile', 'pena'], 'A community opportunity. Missiles over Peña.')).toBe(2);
    const r = await subreddit('x');
    // Two common words of the query, repeated: before, this was enough and ranked high.
    await post(
      r,
      'Flat for rent: unit with backup generator',
      'The unit has a backup. A backup for every unit. Unit, backup.',
    );
    const some = await post(r, 'Unit 42 on a fake backup tool', 'Sites served it to coding agents.');
    const most = await post(r, 'gitcopies: Unit 42 found a fake backup skill', 'Served to coding agents.');
    const found = await searchTalk('gitcopies Unit 42 backup skill fake', { days: 7 });
    expect(found.map((t) => t.id)).toEqual([`reddit_post:${most}`, `reddit_post:${some}`]);
  });

  it('a post with most of the words is found among many that repeat one of them', async () => {
    const r = await subreddit('x');
    for (let i = 0; i < 60; i++) await post(r, `storm storm storm ${i}`, 'storm storm storm storm');
    const wanted = await post(r, 'A long post', `${'filler '.repeat(300)} the storm reached Paraguay near Asuncion`);
    const found = await searchTalk('storm Paraguay Asuncion', { days: 7 });
    expect(found.map((t) => t.id)).toEqual([`reddit_post:${wanted}`]);
  });

  it('a question with no usable word finds nothing', async () => {
    const r = await subreddit('x');
    await post(r, 'METR report', 'text');
    expect(await searchTalk('on of it', { days: 7 })).toEqual([]);
  });

  it('4chan is searched in the opening posts of threads, not in the replies (read_thread has those)', async () => {
    await chan('g', 800, 800, 'metr report on task length', 'AI general');
    await chan('g', 800, 801, 'metr report reply under the opening post');
    const found = await searchTalk('METR report task length', { days: 7, source: '4chan' });
    expect(found.map((t) => t.text)).toEqual(['metr report on task length']);
  });

  it('only the subreddits filed under a topic are searched when there is no scope', async () => {
    const filed = await subreddit('singularity', ['ai']);
    const unfiled = await subreddit('random', []);
    await post(filed, 'METR report discussion', 'task length');
    await post(unfiled, 'METR report discussion', 'task length');
    const found = await searchTalk('METR report task length', { days: 7 });
    expect(found.map((t) => t.source)).toEqual(['r/singularity']);
  });
});

describe('readThread', () => {
  it('a Reddit post gives its best scored comments, oldest first, without the deleted ones, and says how many were left out', async () => {
    const r = await subreddit('singularity');
    const p = await post(r, 'METR report', 'the post');
    await comment(p, 'old and low', 1, 10);
    await comment(p, 'best', 90, 5);
    await comment(p, 'second', 50, 2);
    await comment(p, '[deleted]', 100, 1);
    const thread = (await readThread({ type: 'reddit', postId: p }))!;
    expect(thread.head).toMatchObject({ kind: 'reddit_post', source: 'r/singularity', title: 'METR report' });
    expect(thread.entries.map((e) => [e.text, e.score])).toEqual([
      ['old and low', 1],
      ['best', 90],
      ['second', 50],
    ]);
    expect(thread.note).toBeNull(); // all the comments we have are shown
  });

  it('only the best scored comments come when there are more than the limit', async () => {
    const r = await subreddit('x');
    const p = await post(r, 'Busy thread', 'text');
    for (let i = 0; i < 35; i++) await comment(p, `comment ${i}`, i);
    const thread = (await readThread({ type: 'reddit', postId: p }))!;
    expect(thread.entries).toHaveLength(30);
    expect(thread.entries.some((e) => e.text === 'comment 0')).toBe(false); // the lowest scored are left out
    expect(thread.entries.some((e) => e.text === 'comment 34')).toBe(true);
    expect(thread.note).toBe('30 of the 35 comments we have, the best scored ones.');
  });

  it('a tweet gives the tweets it answers and the tweets that answer it', async () => {
    const a = await account();
    await tweet(a, '10', 'the original claim', { user: 'first' });
    await tweet(a, '11', 'a followed account replies', { replyTo: '10', user: 'second' });
    await tweet(a, '12', 'and a reply to that reply', { replyTo: '11', user: 'third' });
    await tweet(a, '13', 'another answer to the middle one', { replyTo: '11', user: 'fourth' });
    const thread = (await readThread({ type: 'tweet', externalId: '11' }))!;
    expect(thread.head.text).toBe('a followed account replies');
    expect(thread.entries.map((e) => e.text)).toEqual([
      'the original claim', // what it answers
      'and a reply to that reply',
      'another answer to the middle one',
    ]);
    expect(thread.note).toMatch(/accounts we follow/);
  });

  it('a 4chan thread gives its opening post and the posts under it in order', async () => {
    await chan('g', 700, 700, 'the opening post', 'AI general');
    await chan('g', 700, 701, 'first reply');
    await chan('g', 700, 703, 'second reply');
    await chan('g', 999, 999, 'another thread');
    const thread = (await readThread({ type: 'chan', board: 'g', threadNo: 700 }))!;
    expect(thread.head).toMatchObject({ kind: 'chan_post', title: 'AI general', text: 'the opening post' });
    expect(thread.entries.map((e) => e.text)).toEqual(['first reply', 'second reply']);
    expect(thread.note).toBeNull();
  });

  it('a thread that is not in the database is null', async () => {
    expect(await readThread({ type: 'reddit', postId: 99999 })).toBeNull();
    expect(await readThread({ type: 'tweet', externalId: 'nope' })).toBeNull();
    expect(await readThread({ type: 'chan', board: 'g', threadNo: 1 })).toBeNull();
  });
});

describe('bounded', () => {
  it('a search that takes longer than its limit is reported slow, not failed', async () => {
    expect(await bounded((db) => db.unsafe('SELECT pg_sleep(2)') as never, 100)).toEqual({ rows: [], slow: true });
    expect(await bounded(async () => [1, 2], 5000)).toEqual({ rows: [1, 2], slow: false });
  });
});
