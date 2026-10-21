// Asks over the tweets of a list or of some accounts (analyze/steps/ask.ts does the work, docs/designs/twitter-ask.html is the design).
// Making an ask picks its tweets at once, into ask_items: one per distinct tweet (a retweet counts as its original), so the total is
// known and fixed from the start, and the worker's progress is the rows it has judged.
import { client as sql } from '../store/db';
import { ASK } from '../analyze/config';
import { estimateUsd } from '../analyze/lib/ask';
import type { TwitterAsk, TwitterAskSummary } from './contract';

export interface NewAsk {
  filterQuestion: string;
  summaryQuestion: string;
  list: string | null; // exactly one of list and usernames
  usernames: string[];
  days: number;
}

export type CreateResult =
  | { id: number; total: number; estimateUsd: number }
  | { tooMany: number } // distinct tweets in scope: over ASK.maxTweets
  | { noScope: string }; // what is wrong with the scope: no such list, no such account, no tweets

export interface AskStore {
  create(ask: NewAsk): Promise<CreateResult>;
  list(limit: number): Promise<TwitterAskSummary[]>;
  get(id: number): Promise<TwitterAsk | null>;
  // 'finished' = it was already done, failed or cancelled.
  cancel(id: number): Promise<'cancelled' | 'unknown' | 'finished'>;
}

interface Row {
  id: number;
  created_at: string;
  filter_question: string;
  summary_question: string;
  list: string | null;
  usernames: string[];
  window_start: string;
  window_end: string;
  status: TwitterAskSummary['status'];
  total: number;
  processed: number;
  passed: number;
  estimate_usd: string;
  cost_usd: string;
  error: string | null;
  result?: TwitterAsk['result'];
}

const COLUMNS = sql`id::int, created_at::text, filter_question, summary_question, list, usernames, window_start::text, window_end::text,
  status, total, processed, passed, estimate_usd::text, cost_usd::text, error`;
const iso = (t: string) => new Date(t).toISOString();

const toSummary = (r: Row): TwitterAskSummary => ({
  id: r.id,
  createdAt: iso(r.created_at),
  filterQuestion: r.filter_question,
  summaryQuestion: r.summary_question,
  list: r.list,
  usernames: r.usernames,
  windowStart: iso(r.window_start),
  windowEnd: iso(r.window_end),
  status: r.status,
  total: r.total,
  processed: r.processed,
  passed: r.passed,
  estimateUsd: Number(r.estimate_usd),
  costUsd: Number(r.cost_usd),
  error: r.error,
});

export const dbAsks: AskStore = {
  async create(ask) {
    const names = ask.usernames.map((u) => u.toLowerCase());
    // The tweets of the scope in the window, one per original (the lowest id among the copies a retweet made).
    const scope = (start: Date, end: Date) => sql`
      FROM tweets t JOIN twitter_accounts a ON a.id = t.account_id
      WHERE t.published_at >= ${start.toISOString()}::timestamptz AND t.published_at < ${end.toISOString()}::timestamptz
        AND ${ask.list ? sql`${ask.list} = ANY(a.lists)` : sql`lower(a.username) = ANY(${names})`}`;

    if (ask.list) {
      const [known] = await sql`SELECT 1 FROM twitter_accounts WHERE ${ask.list} = ANY(lists) LIMIT 1`;
      if (!known) return { noScope: `there is no list called ${ask.list}` };
    } else {
      const found = await sql<
        { username: string }[]
      >`SELECT username FROM twitter_accounts WHERE lower(username) = ANY(${names})`;
      if (!found.length) return { noScope: 'none of these accounts is followed' };
    }
    const end = new Date();
    const start = new Date(end.getTime() - ask.days * 86_400_000);
    const [count] = await sql<
      { n: number }[]
    >`SELECT count(DISTINCT coalesce(t.retweeted_external_id, t.external_id))::int AS n ${scope(start, end)}`;
    const n = count?.n ?? 0;
    if (n > ASK.maxTweets) return { tooMany: n };
    if (n === 0)
      return {
        noScope: `no tweets of ${ask.list ? `the list ${ask.list}` : 'these accounts'} in the last ${ask.days} days`,
      };

    return sql.begin(async (tx) => {
      const [job] = await tx<{ id: number }[]>`
        INSERT INTO ask_jobs (filter_question, summary_question, list, usernames, window_start, window_end)
        VALUES (${ask.filterQuestion}, ${ask.summaryQuestion}, ${ask.list}, ${ask.list ? [] : ask.usernames}, ${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz)
        RETURNING id::int`;
      const inserted = await tx`
        INSERT INTO ask_items (ask_id, tweet_id)
        SELECT ${job!.id}, min(t.id) ${scope(start, end)} GROUP BY coalesce(t.retweeted_external_id, t.external_id)
        RETURNING tweet_id`;
      // Tweets can arrive between the count and the insert; the limit holds for what was really chosen.
      if (inserted.length > ASK.maxTweets) throw new Error(`${inserted.length} tweets in scope`);
      const estimate = estimateUsd(inserted.length);
      await tx`UPDATE ask_jobs SET total = ${inserted.length}, estimate_usd = ${estimate.toFixed(4)} WHERE id = ${job!.id}`;
      return { id: job!.id, total: inserted.length, estimateUsd: estimate };
    });
  },

  async list(limit) {
    return (await sql<Row[]>`SELECT ${COLUMNS} FROM ask_jobs ORDER BY id DESC LIMIT ${limit}`).map(toSummary);
  },

  async get(id) {
    const [row] = await sql<Row[]>`SELECT ${COLUMNS}, result FROM ask_jobs WHERE id = ${id}`;
    if (!row) return null;
    const matches = await sql<
      {
        key: string;
        account: string;
        author: string | null;
        body: string | null;
        url: string | null;
        published_at: string;
        reason: string | null;
      }[]
    >`
      SELECT 't' || t.id AS key, a.username AS account, t.author, t.body, t.url, t.published_at::text, i.reason
      FROM ask_items i JOIN tweets t ON t.id = i.tweet_id JOIN twitter_accounts a ON a.id = t.account_id
      WHERE i.ask_id = ${id} AND i.pass ORDER BY t.published_at DESC, t.id DESC LIMIT 100`;
    return {
      ...toSummary(row),
      result: row.result ?? null,
      matches: matches.map((m) => ({
        key: m.key,
        account: m.account,
        author: m.author,
        body: m.body,
        url: m.url,
        publishedAt: iso(m.published_at),
        reason: m.reason,
      })),
    };
  },

  async cancel(id) {
    const done = await sql`
      UPDATE ask_jobs SET status = 'cancelled', finished_at = now()
      WHERE id = ${id} AND status IN ('queued', 'filtering', 'summarizing') RETURNING id`;
    if (done.length) return 'cancelled';
    const [exists] = await sql`SELECT 1 FROM ask_jobs WHERE id = ${id}`;
    return exists ? 'finished' : 'unknown';
  },
};

// For a server with no database (the mock source) and for tests that do not care.
export const noAsks: AskStore = {
  create: async () => ({ noScope: 'asks need the database' }),
  list: async () => [],
  get: async () => null,
  cancel: async () => 'unknown',
};
