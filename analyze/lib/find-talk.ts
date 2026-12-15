// What people said, as they said it: the raw posts, tweets and 4chan posts that no model reviewed (deep research, analyze/research/tools.ts).
// Two functions:
//   searchTalk  finds posts by words (names, places, numbers) in the last days; the posts that stage 2 kept are left out, since search_items
//               already has them with a summary
//   readThread  one thread: a Reddit post with its best scored comments, a tweet with the tweets it answers and those that answer it, a 4chan
//               thread's posts
// No vectors here: a raw post has none, and the words are what this is asked for (a lead, a name, a claim). Everything returned is untrusted
// text that a person wrote.
// Measured on the real data, over the network: a week has 144,000 Reddit posts (28,000 in the AI subreddits), 37,000 tweets and
// 307,000 4chan posts, and a text search over all of Reddit takes about 10 s. So: Reddit is searched in the subreddits we have filed under a
// topic (by their ids, which lets the database use its index on subreddit and date), 4chan only in the opening post of each thread (read_thread
// gives the replies), and every search has a time limit, after which that source is left out and the model is told.
import { client as sql } from '../../store/db';
type Db = typeof sql;
import { RESEARCH } from '../config';
import { itemLinks } from './links';
import { searchTerms } from './lookup';

export type TalkKind = 'reddit_post' | 'reddit_comment' | 'tweet' | 'chan_post';
export type TalkSource = 'reddit' | 'twitter' | '4chan';

// Where a thread is, so that read_thread can open it from any post or comment of it.
export type ThreadRef =
  | { type: 'reddit'; postId: number }
  | { type: 'tweet'; externalId: string }
  | { type: 'chan'; board: string; threadNo: number };

export interface Talk {
  id: string; // what it is, stable across calls ('reddit_post:12'): the same post found twice keeps its key
  thread: ThreadRef;
  kind: TalkKind;
  source: string; // r/singularity, @name, 4chan/pol
  author: string | null;
  title: string | null;
  text: string;
  url: string | null; // where to read it
  publishedAt: string;
  score: number | null; // a Reddit comment's score
}

// The topic a subreddit is filed under ('ai', 'country:IND') limits a search to the subreddits of that topic, and then only Reddit is searched
// (a tweet has no topic). Without one, all three sources are searched.
export interface TalkQuery {
  days: number;
  source?: TalkSource;
  scope?: string;
}

// What happened inside one search, for the trace.
export interface TalkDetail {
  terms: string[];
  candidates: Record<TalkSource, number>; // matches of each source before the posts with too few of the words were dropped
  slow: TalkSource[]; // sources whose search took longer than the limit and is missing from the result
  returned: number;
}

const tsQuery = (terms: string[]) => terms.join(' | ');

// How many of the query's words a post must have. One or two prove little: "unit" and "backup" are in a flat for rent as well as in a report
// about Unit 42. So a post needs six in ten of the words, and never fewer than two, unless the query has only one or two.
export const wordsNeeded = (terms: number) => (terms <= 2 ? 1 : Math.max(2, Math.ceil(terms * 0.6)));

// How many of the terms begin a word of the text, whatever the accents and the case: "missile" counts for "missiles", and "unit" does not count
// for "community" (a plain substring would).
export function wordsIn(terms: string[], text: string): number {
  const plain = (s: string) =>
    s
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase();
  const words = [...new Set(plain(text).match(/[\p{L}\p{N}]+/gu) ?? [])];
  return terms.filter((term) => words.some((w) => w.startsWith(plain(term)))).length;
}

// The ids of the subreddits filed under a topic (or under any topic): they change rarely, and looking them up costs a scan of a table of 270,000
// subreddits, so they are kept for ten minutes.
const subredditCache = new Map<string, { at: number; ids: number[] }>();
export const forgetSubreddits = () => subredditCache.clear(); // tests

async function subredditIds(scope: string | undefined): Promise<number[]> {
  const key = scope ?? '*';
  const hit = subredditCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.ids;
  const rows = scope
    ? await sql<{ id: number }[]>`SELECT id::int FROM reddit_subreddits WHERE ${scope} = ANY(scopes)`
    : await sql<{ id: number }[]>`SELECT id::int FROM reddit_subreddits WHERE cardinality(scopes) > 0`;
  const ids = rows.map((r) => r.id);
  subredditCache.set(key, { at: Date.now(), ids });
  return ids;
}

// Runs one source's search with a time limit: past it the database cancels the query and the source is reported slow, not failed.
const QUERY_CANCELED = '57014';
export async function bounded<T>(
  run: (db: Db) => Promise<T[]>,
  ms = RESEARCH.talkTimeoutMs,
): Promise<{ rows: T[]; slow: boolean }> {
  try {
    const rows = await sql.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL statement_timeout = ${Math.round(ms)}`);
      return run(tx as unknown as Db);
    });
    return { rows: rows as T[], slow: false };
  } catch (e) {
    if ((e as { code?: string }).code === QUERY_CANCELED) return { rows: [], slow: true };
    throw e;
  }
}
const iso = (s: string) => new Date(s).toISOString();

// The kept items are in search_items; a post that stage 2 kept is not "unreviewed".
const keptReddit = sql`EXISTS (SELECT 1 FROM analyzable_items a WHERE a.reddit_post_id = p.id AND a.state IN ('ready', 'reported'))`;
const keptTweet = sql`EXISTS (SELECT 1 FROM analyzable_items a WHERE a.tweet_id = t.id AND a.state IN ('ready', 'reported'))`;
const keptChan = sql`EXISTS (SELECT 1 FROM analyzable_items a WHERE a.chan_post_id = c.id AND a.state IN ('ready', 'reported'))`;

type Ranked = Talk & { rank: number };

// How many of the query's words a row has (`v.v` is its words). The candidates of a source are taken in this order, so that a post with most
// of the words is not pushed out by forty posts that repeat one of them.
const wordsMatched = (terms: string[]) =>
  sql`(SELECT count(*) FROM unnest(${terms}::text[]) AS w(word) WHERE v.v @@ to_tsquery('simple', w.word))`;

async function redditPosts(db: Db, terms: string[], q: TalkQuery, subs: number[]): Promise<Ranked[]> {
  const query = tsQuery(terms);
  if (!subs.length) return [];
  const rows = await db<
    {
      id: number;
      sub: string;
      title: string;
      body: string | null;
      url: string | null;
      permalink: string;
      author: string | null;
      published_at: string;
      rank: number;
    }[]
  >`
    WITH q AS (SELECT to_tsquery('simple', ${query}) AS q)
    SELECT p.id::int AS id, r.name AS sub, p.title, p.body, p.url, p.permalink, p.author, p.published_at::text AS published_at,
           ts_rank(v.v, q.q, 1)::float8 AS rank
    FROM reddit_posts p
    JOIN reddit_subreddits r ON r.id = p.subreddit_id, q,
    LATERAL (SELECT to_tsvector('simple', p.title || ' ' || coalesce(p.body, '')) AS v) v
    WHERE p.published_at >= now() - make_interval(days => ${q.days}) AND v.v @@ q.q
      AND p.subreddit_id = ANY(${subs}::bigint[])
      AND NOT ${keptReddit}
    ORDER BY ${wordsMatched(terms)} DESC, rank DESC LIMIT ${RESEARCH.talkTake}`;
  return rows.map((r) => ({
    id: `reddit_post:${r.id}`,
    thread: { type: 'reddit', postId: r.id },
    kind: 'reddit_post',
    source: `r/${r.sub}`,
    author: r.author,
    title: r.title,
    text: r.body ?? '',
    url: itemLinks('reddit_post', r.url, r.permalink).discussionUrl ?? itemLinks('reddit_post', r.url, r.permalink).url,
    publishedAt: iso(r.published_at),
    score: null,
    rank: r.rank,
  }));
}

async function tweets(db: Db, terms: string[], q: TalkQuery): Promise<Ranked[]> {
  const query = tsQuery(terms);
  const rows = await db<
    {
      id: number;
      external_id: string;
      author: string;
      body: string;
      url: string | null;
      published_at: string;
      rank: number;
    }[]
  >`
    WITH q AS (SELECT to_tsquery('simple', ${query}) AS q)
    SELECT t.id::int AS id, t.external_id, coalesce(t.author, t.timeline_username) AS author, t.body, t.url,
           t.published_at::text AS published_at, ts_rank(v.v, q.q, 1)::float8 AS rank
    FROM tweets t, q, LATERAL (SELECT to_tsvector('simple', coalesce(t.body, '')) AS v) v
    WHERE NOT t.is_retweet AND t.body IS NOT NULL AND t.published_at >= now() - make_interval(days => ${q.days})
      AND v.v @@ q.q AND NOT ${keptTweet}
    ORDER BY ${wordsMatched(terms)} DESC, rank DESC LIMIT ${RESEARCH.talkTake}`;
  return rows.map((r) => ({
    id: `tweet:${r.external_id}`,
    thread: { type: 'tweet', externalId: r.external_id },
    kind: 'tweet',
    source: `@${r.author}`,
    author: r.author,
    title: null,
    text: r.body,
    url: itemLinks('tweet', r.url, null).url,
    publishedAt: iso(r.published_at),
    score: null,
    rank: r.rank,
  }));
}

async function chanPosts(db: Db, terms: string[], q: TalkQuery): Promise<Ranked[]> {
  const query = tsQuery(terms);
  const rows = await db<
    {
      id: number;
      board: string;
      thread_no: number;
      post_no: number;
      subject: string | null;
      body: string | null;
      url: string | null;
      is_op: boolean;
      published_at: string;
      rank: number;
    }[]
  >`
    WITH q AS (SELECT to_tsquery('simple', ${query}) AS q)
    SELECT c.id::int AS id, c.board, c.thread_no::int AS thread_no, c.post_no::int AS post_no, c.thread_subject AS subject, c.body, c.url,
           c.is_op, c.published_at::text AS published_at, ts_rank(v.v, q.q, 1)::float8 AS rank
    FROM chan_posts c, q, LATERAL (SELECT to_tsvector('simple', coalesce(c.thread_subject, '') || ' ' || coalesce(c.body, '')) AS v) v
    WHERE c.is_op AND c.published_at >= now() - make_interval(days => ${q.days}) AND v.v @@ q.q AND NOT ${keptChan}
    ORDER BY ${wordsMatched(terms)} DESC, rank DESC LIMIT ${RESEARCH.talkTake}`;
  return rows.map((r) => ({
    id: `chan_post:${r.id}`,
    thread: { type: 'chan', board: r.board, threadNo: r.thread_no },
    kind: 'chan_post',
    source: `4chan/${r.board}`,
    author: null,
    title: r.subject,
    text: r.body ?? '',
    url: itemLinks('chan_post', r.url, null).url,
    publishedAt: iso(r.published_at),
    score: null,
    rank: r.rank,
  }));
}

// The posts that are about the words, at most RESEARCH.talkResults: those with the most of the query's words first, and among those the best
// ranked. A post needs most of the words (wordsNeeded), so that one or two common words do not bring in every post that has them.
export async function searchTalk(
  description: string,
  q: TalkQuery,
  onDetail?: (d: TalkDetail) => void,
): Promise<Talk[]> {
  const terms = searchTerms(description);
  const candidates: Record<TalkSource, number> = { reddit: 0, twitter: 0, '4chan': 0 };
  if (!terms.length) {
    onDetail?.({ terms, candidates, slow: [], returned: 0 });
    return [];
  }
  const wanted = (s: TalkSource) => (q.scope ? s === 'reddit' : !q.source || q.source === s);
  const none = { rows: [] as Ranked[], slow: false };
  const [reddit, twitter, chan] = await Promise.all([
    wanted('reddit') ? subredditIds(q.scope).then((subs) => bounded((db) => redditPosts(db, terms, q, subs))) : none,
    wanted('twitter') ? bounded((db) => tweets(db, terms, q)) : none,
    wanted('4chan') ? bounded((db) => chanPosts(db, terms, q)) : none,
  ]);
  candidates.reddit = reddit.rows.length;
  candidates.twitter = twitter.rows.length;
  candidates['4chan'] = chan.rows.length;
  const slow = (
    [
      [reddit, 'reddit'],
      [twitter, 'twitter'],
      [chan, '4chan'],
    ] as const
  )
    .filter(([r]) => r.slow)
    .map(([, name]) => name);
  const need = wordsNeeded(terms.length);
  const out = [...reddit.rows, ...twitter.rows, ...chan.rows]
    .map((t) => ({ ...t, words: wordsIn(terms, `${t.title ?? ''} ${t.text}`) }))
    .filter((t) => t.words >= need)
    .sort((a, b) => b.words - a.words || b.rank - a.rank || a.id.localeCompare(b.id))
    .slice(0, RESEARCH.talkResults)
    .map(({ rank: _rank, words: _words, ...talk }) => talk);
  onDetail?.({ terms, candidates, slow, returned: out.length });
  return out;
}

export interface Thread {
  head: Talk; // the post, tweet or opening post the thread is about
  entries: Talk[]; // what was said under it, oldest first
  note: string | null; // what the reader should know about what is missing
}

// One thread. null when it is not in the database any more.
export async function readThread(ref: ThreadRef): Promise<Thread | null> {
  if (ref.type === 'reddit') return redditThread(ref.postId);
  if (ref.type === 'tweet') return tweetThread(ref.externalId);
  return chanThread(ref.board, ref.threadNo);
}

async function redditThread(postId: number): Promise<Thread | null> {
  const [p] = await sql<
    {
      id: number;
      sub: string;
      title: string;
      body: string | null;
      url: string | null;
      permalink: string;
      author: string | null;
      published_at: string;
    }[]
  >`
    SELECT p.id::int AS id, r.name AS sub, p.title, p.body, p.url, p.permalink, p.author, p.published_at::text AS published_at
    FROM reddit_posts p JOIN reddit_subreddits r ON r.id = p.subreddit_id WHERE p.id = ${postId}`;
  if (!p) return null;
  const thread: ThreadRef = { type: 'reddit', postId };
  const links = itemLinks('reddit_post', p.url, p.permalink);
  const head: Talk = {
    id: `reddit_post:${p.id}`,
    thread,
    kind: 'reddit_post',
    source: `r/${p.sub}`,
    author: p.author,
    title: p.title,
    text: p.body ?? '',
    url: links.discussionUrl ?? links.url,
    publishedAt: iso(p.published_at),
    score: null,
  };
  // The best scored comments (the latest score we saw of each), then read oldest first, so a reply follows what it answers.
  const rows = await sql<
    {
      id: number;
      author: string | null;
      body: string;
      url: string | null;
      published_at: string;
      score: number | null;
    }[]
  >`
    SELECT c.id::int AS id, c.author, c.body, c.url, c.published_at::text AS published_at, s.score
    FROM reddit_comments c
    LEFT JOIN LATERAL (SELECT score FROM reddit_comment_snapshots WHERE comment_id = c.id ORDER BY observed_at DESC LIMIT 1) s ON true
    WHERE c.post_id = ${postId} AND c.body IS NOT NULL AND c.body NOT IN ('[deleted]', '[removed]')
    ORDER BY s.score DESC NULLS LAST, c.published_at DESC LIMIT ${RESEARCH.threadComments}`;
  const total = (
    await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM reddit_comments
      WHERE post_id = ${postId} AND body IS NOT NULL AND body NOT IN ('[deleted]', '[removed]')`
  )[0]!.n;
  const entries: Talk[] = rows
    .map((c) => ({
      id: `reddit_comment:${c.id}`,
      thread,
      kind: 'reddit_comment' as const,
      source: `r/${p.sub}`,
      author: c.author,
      title: null,
      text: c.body,
      url: itemLinks('reddit_comment', c.url ?? p.permalink, null).url,
      publishedAt: iso(c.published_at),
      score: c.score,
    }))
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  return {
    head,
    entries,
    note:
      total > entries.length
        ? `${entries.length} of the ${total} comments we have, the best scored ones.`
        : total === 0
          ? 'We have no comments of this post.'
          : null,
  };
}

interface TweetRow {
  id: number;
  external_id: string;
  author: string;
  body: string;
  url: string | null;
  published_at: string;
  reply_to: string | null;
}
const tweetTalk = (r: TweetRow): Talk => ({
  id: `tweet:${r.external_id}`,
  thread: { type: 'tweet', externalId: r.external_id },
  kind: 'tweet',
  source: `@${r.author}`,
  author: r.author,
  title: null,
  text: r.body,
  url: itemLinks('tweet', r.url, null).url,
  publishedAt: iso(r.published_at),
  score: null,
});

// Only the tweets of the accounts we follow are stored: the thread is what we have, the tweets this one answers (up to three, when we have
// them) and the tweets that answer it.
async function tweetThread(externalId: string): Promise<Thread | null> {
  const one = (id: string) => sql<TweetRow[]>`
    SELECT t.id::int AS id, t.external_id, coalesce(t.author, t.timeline_username) AS author, t.body, t.url, t.published_at::text AS published_at,
           t.in_reply_to_external_id AS reply_to
    FROM tweets t WHERE t.external_id = ${id} AND t.body IS NOT NULL ORDER BY t.is_retweet LIMIT 1`;
  const [head] = await one(externalId);
  if (!head) return null;
  const before: TweetRow[] = [];
  for (let at = head.reply_to; at && before.length < 3;) {
    const [parent] = await one(at);
    if (!parent) break;
    before.unshift(parent);
    at = parent.reply_to;
  }
  const replies = await sql<TweetRow[]>`
    SELECT t.id::int AS id, t.external_id, coalesce(t.author, t.timeline_username) AS author, t.body, t.url, t.published_at::text AS published_at,
           t.in_reply_to_external_id AS reply_to
    FROM tweets t WHERE t.in_reply_to_external_id = ${externalId} AND NOT t.is_retweet AND t.body IS NOT NULL
    ORDER BY t.published_at LIMIT ${RESEARCH.threadComments}`;
  return {
    head: tweetTalk(head),
    entries: [...before, ...replies].map(tweetTalk),
    note: 'Only the tweets of the accounts we follow are stored, so replies by anyone else are missing.',
  };
}

async function chanThread(board: string, threadNo: number): Promise<Thread | null> {
  const rows = await sql<
    {
      id: number;
      post_no: number;
      is_op: boolean;
      subject: string | null;
      body: string | null;
      url: string | null;
      published_at: string;
    }[]
  >`
    SELECT id::int AS id, post_no::int AS post_no, is_op, thread_subject AS subject, body, url, published_at::text AS published_at
    FROM chan_posts WHERE board = ${board} AND thread_no = ${threadNo} ORDER BY post_no LIMIT ${RESEARCH.threadComments + 1}`;
  const total = (
    await sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM chan_posts WHERE board = ${board} AND thread_no = ${threadNo}`
  )[0]!.n;
  if (!rows.length) return null;
  const thread: ThreadRef = { type: 'chan', board, threadNo };
  const talk = (r: (typeof rows)[number]): Talk => ({
    id: `chan_post:${r.id}`,
    thread,
    kind: 'chan_post',
    source: `4chan/${board}`,
    author: null,
    title: r.is_op ? r.subject : null,
    text: r.body ?? '',
    url: itemLinks('chan_post', r.url, null).url,
    publishedAt: iso(r.published_at),
    score: null,
  });
  const op = rows.find((r) => r.is_op) ?? rows[0]!;
  const rest = rows.filter((r) => r !== op).slice(0, RESEARCH.threadComments);
  return {
    head: talk(op),
    entries: rest.map(talk),
    note: total > rest.length + 1 ? `The first ${rest.length + 1} of the ${total} posts of the thread.` : null,
  };
}
