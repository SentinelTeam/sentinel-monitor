// Where the settings for Twitter come from and go to: the twitter_accounts table, the same one the collector polls from
// (collect/twitter/scheduler.ts). A list has no table of its own: it is a name in the `lists` column of the accounts that are in it.
// Changing an account's lists changes its tier, and with it how often the collector polls it (collect/twitter/rules.ts).
import type { TransactionSql } from 'postgres';
import { client as sql } from '../store/db';
import { clampInterval, INTERVAL_SECONDS, tierOf } from '../collect/twitter/rules';
import type { TwitterAccount, TwitterAddResult, TwitterList, TwitterReplaceResult, TwitterTweet } from './contract';

// What GET /twitter/tweets asks for. Every field narrows the answer; `limit` is already inside 1–500.
export interface TweetQuery {
  list?: string; // a clean list name: tweets of accounts that are in it
  user?: string; // tweets from this account's timeline
  since?: Date; // published at or after
  before?: Date; // published at or before: the way to the next, older page (the last tweet of the page before comes again: tweets share seconds)
  limit: number;
}

export interface TwitterStore {
  tweets(q: TweetQuery): Promise<TwitterTweet[]>;
  accounts(): Promise<TwitterAccount[]>;
  lists(): Promise<TwitterList[]>;
  // `usernames` are valid and distinct; `list` is a clean list name or null.
  add(usernames: string[], list: string | null): Promise<Omit<TwitterAddResult, 'invalid'>>;
  // 'active' also brings a not_found account back: it is polled at the next cycle. False when there is no such account.
  setStatus(username: string, status: 'active' | 'paused'): Promise<boolean>;
  // Only an account with no tweets can go (the tweets point at it): 'has_tweets' says how many, so the caller can suggest pausing.
  remove(username: string): Promise<'removed' | 'unknown' | { hasTweets: number }>;
  replaceList(name: string, usernames: string[]): Promise<TwitterReplaceResult>;
  // How many accounts lost the name.
  deleteList(name: string): Promise<number>;
}

interface Row {
  id: number;
  username: string;
  lists: string[];
  tier: number;
  status: TwitterAccount['status'];
  next_poll_at: string;
  interval_seconds: number;
  last_error: string | null;
}

const toAccount = (r: Row): TwitterAccount => ({
  username: r.username,
  lists: [...r.lists].sort(),
  tier: r.tier,
  status: r.status,
  nextPollAt: new Date(r.next_poll_at).toISOString(),
  intervalSeconds: r.interval_seconds,
  lastError: r.last_error,
});

const COLUMNS = sql`id::int, username, lists, tier, status, next_poll_at::text, interval_seconds, last_error`;
const sorted = (names: string[]) => [...new Set(names)].sort();
const lower = (names: string[]) => names.map((n) => n.toLowerCase());

export const dbTwitter: TwitterStore = {
  async tweets(q) {
    const rows = await sql<{ id: string; account: string; author: string | null; body: string | null; url: string | null; published_at: string; is_retweet: boolean; lang: string | null }[]>`
      SELECT t.external_id AS id, a.username AS account, t.author, t.body, t.url, t.published_at::text, t.is_retweet, t.lang
      FROM tweets t JOIN twitter_accounts a ON a.id = t.account_id
      WHERE true
        ${q.list ? sql`AND ${q.list} = ANY(a.lists)` : sql``}
        ${q.user ? sql`AND lower(a.username) = ${q.user.toLowerCase()}` : sql``}
        ${q.since ? sql`AND t.published_at >= ${q.since.toISOString()}::timestamptz` : sql``}
        ${q.before ? sql`AND t.published_at <= ${q.before.toISOString()}::timestamptz` : sql``}
      ORDER BY t.published_at DESC, t.id DESC
      LIMIT ${q.limit}`;
    return rows.map((r) => ({
      id: r.id, account: r.account, author: r.author, body: r.body, url: r.url,
      publishedAt: new Date(r.published_at).toISOString(), isRetweet: r.is_retweet, lang: r.lang,
    }));
  },

  async accounts() {
    const rows = await sql<Row[]>`SELECT ${COLUMNS} FROM twitter_accounts ORDER BY lower(username)`;
    return rows.map(toAccount);
  },

  async lists() {
    const rows = await sql<{ name: string; members: string[] }[]>`
      SELECT l AS name, array_agg(username ORDER BY lower(username)) AS members
      FROM twitter_accounts, unnest(lists) AS l GROUP BY l`;
    return rows
      .map((r) => ({ name: r.name, count: r.members.length, tier: tierOf([r.name]), members: r.members }))
      .sort((a, b) => a.tier - b.tier || b.count - a.count || a.name.localeCompare(b.name));
  },

  async add(usernames, list) {
    return sql.begin(async (tx) => {
      const found = await tx<Row[]>`SELECT ${COLUMNS} FROM twitter_accounts WHERE lower(username) = ANY(${lower(usernames)}) FOR UPDATE`;
      const byName = new Map(found.map((r) => [r.username.toLowerCase(), r]));
      const added: string[] = [];
      const existing: string[] = [];
      for (const username of usernames) {
        const row = byName.get(username.toLowerCase());
        if (row) {
          existing.push(row.username);
          if (list && !row.lists.includes(list)) await setLists(tx, row, [...row.lists, list]);
          continue;
        }
        if (await insertNew(tx, username, list ? [list] : [])) added.push(username);
        else {
          // Another request added it between our look and our insert: it is there now, so treat it as followed already.
          const [row] = await tx<Row[]>`SELECT ${COLUMNS} FROM twitter_accounts WHERE lower(username) = ${username.toLowerCase()} FOR UPDATE`;
          existing.push(row!.username);
          if (list && !row!.lists.includes(list)) await setLists(tx, row!, [...row!.lists, list]);
        }
      }
      return { added, existing };
    });
  },

  async setStatus(username, status) {
    // Back to active: poll at once and forget the failures that stopped it.
    const rows =
      status === 'active'
        ? await sql`
            UPDATE twitter_accounts SET status = 'active', consecutive_errors = 0, last_error = NULL, claimed_until = NULL,
              next_poll_at = CASE WHEN status = 'active' THEN next_poll_at ELSE now() END
            WHERE lower(username) = ${username.toLowerCase()} RETURNING id`
        : await sql`UPDATE twitter_accounts SET status = 'paused' WHERE lower(username) = ${username.toLowerCase()} RETURNING id`;
    return rows.length > 0;
  },

  async remove(username) {
    return sql.begin(async (tx) => {
      const [account] = await tx<{ id: number; n: number }[]>`
        SELECT a.id::int, (SELECT count(*)::int FROM tweets t WHERE t.account_id = a.id) AS n
        FROM twitter_accounts a WHERE lower(a.username) = ${username.toLowerCase()} FOR UPDATE`;
      if (!account) return 'unknown' as const;
      if (account.n > 0) return { hasTweets: account.n };
      await tx`DELETE FROM twitter_accounts WHERE id = ${account.id}`;
      return 'removed' as const;
    });
  },

  async replaceList(name, usernames) {
    return sql.begin(async (tx) => {
      const wanted = new Set(lower(usernames));
      const rows = await tx<Row[]>`
        SELECT ${COLUMNS} FROM twitter_accounts WHERE ${name} = ANY(lists) OR lower(username) = ANY(${lower(usernames)}) FOR UPDATE`;
      const joined: string[] = [];
      const left: string[] = [];
      for (const row of rows) {
        const inList = row.lists.includes(name);
        const wantIt = wanted.has(row.username.toLowerCase());
        if (wantIt && !inList) {
          joined.push(row.username);
          await setLists(tx, row, [...row.lists, name]);
        } else if (!wantIt && inList) {
          left.push(row.username);
          await setLists(tx, row, row.lists.filter((l) => l !== name));
        }
      }
      const known = new Set(rows.map((r) => r.username.toLowerCase()));
      const added: string[] = [];
      for (const username of usernames.filter((u) => !known.has(u.toLowerCase()))) {
        if (await insertNew(tx, username, [name])) added.push(username);
        else {
          // Another request created it between our look and our insert: it only needs the list.
          const [row] = await tx<Row[]>`SELECT ${COLUMNS} FROM twitter_accounts WHERE lower(username) = ${username.toLowerCase()} FOR UPDATE`;
          if (!row!.lists.includes(name)) await setLists(tx, row!, [...row!.lists, name]);
          joined.push(row!.username);
        }
      }
      return { added, joined, left };
    });
  },

  async deleteList(name) {
    return sql.begin(async (tx) => {
      const rows = await tx<Row[]>`SELECT ${COLUMNS} FROM twitter_accounts WHERE ${name} = ANY(lists) FOR UPDATE`;
      for (const row of rows) await setLists(tx, row, row.lists.filter((l) => l !== name));
      return rows.length;
    });
  },
};

// A new account, active and due now, in the tier its lists give. False when the username is already there (another request got there
// first: the unique index is on lower(username), so the capitalisation does not matter).
async function insertNew(tx: TransactionSql, username: string, lists: string[]): Promise<boolean> {
  const tier = tierOf(lists);
  const rows = await tx`
    INSERT INTO twitter_accounts (username, lists, tier, status, added_via, interval_seconds, next_poll_at)
    VALUES (${username}, ${lists}, ${tier}, 'active', 'settings', ${INTERVAL_SECONDS[tier]!}, now())
    ON CONFLICT ((lower(username))) DO NOTHING
    RETURNING id`;
  return rows.length > 0;
}

// New lists, new tier, and the poll interval moved into the new tier's range (an account that becomes tier 0 would otherwise
// wait out a 6-hour interval first). The next poll is not moved, except to bring it forward when the new interval is shorter.
async function setLists(tx: TransactionSql, row: Row, lists: string[]): Promise<void> {
  const next = sorted(lists);
  const tier = tierOf(next);
  const interval = clampInterval(row.interval_seconds, tier);
  await tx`
    UPDATE twitter_accounts
    SET lists = ${next}, tier = ${tier}, interval_seconds = ${interval},
        next_poll_at = CASE WHEN status = 'active' THEN least(next_poll_at, now() + make_interval(secs => ${interval})) ELSE next_poll_at END
    WHERE id = ${row.id}`;
}

// For a server with no database (the mock source) and for tests that do not care.
export const noTwitter: TwitterStore = {
  tweets: async () => [],
  accounts: async () => [],
  lists: async () => [],
  add: async () => ({ added: [], existing: [] }),
  setStatus: async () => false,
  remove: async () => 'unknown',
  replaceList: async () => ({ added: [], joined: [], left: [] }),
  deleteList: async () => 0,
};
