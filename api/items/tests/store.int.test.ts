// What GET /items reads, on a real database: one row of every kind, and the filters over them.
import { beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { dbItems, type ItemQuery } from '../store';

const ago = (hours: number) => `${hours} hours`;
const all: ItemQuery['kinds'] = ['news_article', 'reddit_post', 'reddit_comment', 'tweet', 'chan_post'];
const query = (over: Partial<ItemQuery> = {}): ItemQuery => ({
  kinds: all,
  since: new Date(Date.now() - 7 * 86_400_000),
  limit: 50,
  ...over,
});
const keys = async (over: Partial<ItemQuery> = {}) => (await dbItems.items(query(over))).map((i) => i.key);

let ids: Record<string, number> = {};

beforeEach(async () => {
  await resetData();
  const [news] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, title, body, url, published_at, text_status, lang)
    VALUES ('n1', 'rss:ndtv', 'Oil prices rise', 'Crude is up 5% on supply fears', 'https://ndtv.test/oil', now() - ${ago(1)}::interval, 'kept', 'en') RETURNING id::int`;
  const [sub] = await sql<
    { id: number }[]
  >`INSERT INTO reddit_subreddits (name, tier, status, discovered_via) VALUES ('worldnews', 0, 'active', 'test') RETURNING id::int`;
  const [post] = await sql<{ id: number }[]>`
    INSERT INTO reddit_posts (external_id, url, author, title, body, published_at, subreddit_id, permalink, content_hash)
    VALUES ('p1', '/r/worldnews/comments/abc/x/', 'bob', 'Ceasefire talks begin', 'Details inside', now() - ${ago(2)}::interval, ${sub!.id}, '/r/worldnews/comments/abc/x/', 'h1') RETURNING id::int`;
  const [comment] = await sql<{ id: number }[]>`
    INSERT INTO reddit_comments (external_id, author, body, published_at, post_id, parent_external_id, content_hash)
    VALUES ('c1', 'carol', 'This is 100% wrong', now() - ${ago(3)}::interval, ${post!.id}, 't3_abc', 'h2') RETURNING id::int`;
  const [acct] = await sql<{ id: number }[]>`
    INSERT INTO twitter_accounts (username, lists, added_via, interval_seconds, next_poll_at) VALUES ('WhiteHouse', ${['whitehouse']}, 'test', 900, now()) RETURNING id::int`;
  const [tw] = await sql<{ id: number }[]>`
    INSERT INTO tweets (external_id, url, author, body, published_at, account_id, timeline_username, is_retweet, lang)
    VALUES ('t1', 'https://x.com/WhiteHouse/status/1', 'WhiteHouse', 'A statement on oil', now() - ${ago(4)}::interval, ${acct!.id}, 'WhiteHouse', false, 'en') RETURNING id::int`;
  const [rt] = await sql<{ id: number }[]>`
    INSERT INTO tweets (external_id, url, author, body, published_at, account_id, timeline_username, is_retweet, retweeted_external_id)
    VALUES ('t2', 'https://x.com/Other/status/9', 'Other', 'Something retweeted', now() - ${ago(5)}::interval, ${acct!.id}, 'WhiteHouse', true, '9') RETURNING id::int`;
  const [chanOp] = await sql<{ id: number }[]>`
    INSERT INTO chan_posts (external_id, url, published_at, board, thread_no, post_no, is_op, thread_subject, body)
    VALUES ('g/100', 'https://boards.4chan.org/g/thread/100', now() - ${ago(6)}::interval, 'g', 100, 100, true, 'Kernel thread', 'Opening post') RETURNING id::int`;
  const [chanReply] = await sql<{ id: number }[]>`
    INSERT INTO chan_posts (external_id, url, published_at, board, thread_no, post_no, is_op, thread_subject, body)
    VALUES ('g/101', 'https://boards.4chan.org/g/thread/100#p101', now() - ${ago(7)}::interval, 'g', 100, 101, false, 'Kernel thread', 'A reply') RETURNING id::int`;
  ids = {
    news: news!.id,
    post: post!.id,
    comment: comment!.id,
    tweet: tw!.id,
    rt: rt!.id,
    chanOp: chanOp!.id,
    chanReply: chanReply!.id,
  };
});

describe('GET /items, the store', () => {
  it('lists every kind together, newest first, with the letter of its kind in the key', async () => {
    expect(await keys()).toEqual([
      `n${ids.news}`,
      `p${ids.post}`,
      `c${ids.comment}`,
      `t${ids.tweet}`,
      `t${ids.rt}`,
      `x${ids.chanOp}`,
      `x${ids.chanReply}`,
    ]);
  });

  it('cuts the merged list at the limit, from the newest of all kinds', async () => {
    expect(await keys({ limit: 3 })).toEqual([`n${ids.news}`, `p${ids.post}`, `c${ids.comment}`]);
  });

  it('can ask for some kinds only', async () => {
    expect(await keys({ kinds: ['tweet'] })).toEqual([`t${ids.tweet}`, `t${ids.rt}`]);
    expect(await keys({ kinds: ['chan_post', 'news_article'] })).toEqual([
      `n${ids.news}`,
      `x${ids.chanOp}`,
      `x${ids.chanReply}`,
    ]);
    expect(await dbItems.items(query({ kinds: [] }))).toEqual([]);
  });

  it('keeps to the period, and before is inclusive', async () => {
    expect(await keys({ since: new Date(Date.now() - 2.5 * 3_600_000) })).toEqual([`n${ids.news}`, `p${ids.post}`]);
    const [, , third] = await dbItems.items(query());
    expect(await keys({ before: new Date(third!.publishedAt), limit: 2 })).toEqual([
      `c${ids.comment}`,
      `t${ids.tweet}`,
    ]);
  });

  it('finds a source by part of its name, with or without the prefix', async () => {
    expect(await keys({ source: 'ndtv' })).toEqual([`n${ids.news}`]);
    expect(await keys({ source: 'r/world' })).toEqual([`p${ids.post}`, `c${ids.comment}`]);
    expect(await keys({ source: '@whitehouse' })).toEqual([`t${ids.tweet}`, `t${ids.rt}`]); // the account we follow, retweets included
    expect(await keys({ source: '4chan/g' })).toEqual([`x${ids.chanOp}`, `x${ids.chanReply}`]);
    expect(await keys({ source: 'nowhere' })).toEqual([]);
  });

  it('searches the words of the title and the text, case aside, and takes % and _ as themselves', async () => {
    expect(await keys({ q: 'OIL' })).toEqual([`n${ids.news}`, `t${ids.tweet}`]);
    expect(await keys({ q: 'kernel' })).toEqual([`x${ids.chanOp}`, `x${ids.chanReply}`]); // the thread's subject
    expect(await keys({ q: '100%' })).toEqual([`c${ids.comment}`]);
    expect(await keys({ q: '%' })).toEqual([`n${ids.news}`, `c${ids.comment}`]); // the two that contain one: not "everything"
    expect(await keys({ q: 'a_b' })).toEqual([]);
  });

  it('keeps the tweets of a list', async () => {
    expect(await keys({ kinds: ['tweet'], list: 'whitehouse' })).toEqual([`t${ids.tweet}`, `t${ids.rt}`]);
    expect(await keys({ kinds: ['tweet'], list: 'econ' })).toEqual([]);
  });

  it('gives what a reader needs to understand each kind', async () => {
    const by = new Map((await dbItems.items(query())).map((i) => [i.key, i]));
    expect(by.get(`n${ids.news}`)).toMatchObject({
      source: 'rss:ndtv',
      title: 'Oil prices rise',
      url: 'https://ndtv.test/oil',
      context: null,
    });
    expect(by.get(`p${ids.post}`)).toMatchObject({
      source: 'r/worldnews',
      url: 'https://www.reddit.com/r/worldnews/comments/abc/x/',
    }); // a relative link made absolute
    expect(by.get(`c${ids.comment}`)).toMatchObject({
      source: 'r/worldnews',
      title: null,
      context: 'Ceasefire talks begin',
      url: 'https://www.reddit.com/r/worldnews/comments/abc/x/',
    }); // the post's page: a comment has no link of its own
    expect(by.get(`t${ids.tweet}`)).toMatchObject({ source: '@WhiteHouse', context: null, lang: 'en' });
    expect(by.get(`t${ids.rt}`)).toMatchObject({
      source: '@Other',
      author: 'Other',
      context: 'retweeted by @WhiteHouse',
    });
    expect(by.get(`x${ids.chanOp}`)).toMatchObject({
      source: '4chan/g',
      title: 'Kernel thread',
      context: null,
      author: null,
    });
    expect(by.get(`x${ids.chanReply}`)).toMatchObject({ title: null, context: 'Kernel thread' });
  });
});
