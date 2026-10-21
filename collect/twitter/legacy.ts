// Import tweets from the old Go worker's table (tweets0x001) into ours. The old table keeps five columns: id, tweet_id,
// tweet_text, created_at (UTC, checked against Twitter's snowflake ids), username. So a tweet from there has no language, no
// reply id, no t.co expansion and, on a retweet, no id for the original: its text is "RT @author: text" cut at about 140
// characters. Everything here is pure or injected (no network, no legacy connection): legacy-source.ts reads the old
// database, legacy-main.ts is the command.
import { db } from '../../store/db';
import { tweets, twitterAccounts } from '../../store/schema';
import { sha256 } from '../_shared/util';

export type TweetRow = typeof tweets.$inferInsert;

export interface LegacyTweet {
  id: number; // the old table's serial id (it burns about 100 ids per stored tweet, so it is not a count)
  tweetId: string; // Twitter's id; for a retweet, the retweet's own
  text: string;
  createdAt: string; // "2026-10-09 18:15:57": timestamp without time zone, UTC
  username: string; // whose timeline it came from
}

// Where the old rows come from: the real database (legacy-source.ts) or, in tests, an array.
export interface LegacySource {
  // An id a little before the first tweet created at `from`, to start paging from.
  findStartId(from: Date): Promise<number>;
  // Up to `limit` rows with an id above `afterId`, in id order. Empty at the end.
  page(afterId: number, limit: number): Promise<LegacyTweet[]>;
}

export const legacyTime = (s: string): Date => new Date(`${s.replace(' ', 'T')}Z`);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>' };
const decode = (s: string) => s.replace(/&(amp|lt|gt);/g, (_, n: string) => ENTITIES[n]!);
const RETWEET = /^RT @(\w{1,15}): ([\s\S]*)$/;

// One old row as one of ours. A retweet: author is the ORIGINAL's, the body is the text without "RT @x: " (cut at ~140
// characters by Twitter), external_id and the time are the retweet's, like the live collector. The old table has no id
// for the original, so retweeted_external_id is a stable key made from the original author and the cut text: the same
// tweet retweeted by ten accounts gets the same key, and the analysis (which counts retweets of one original once) keeps one.
export function toLegacyRow(t: LegacyTweet, account: { id: number; username: string }, importedAt: Date): TweetRow {
  const rt = RETWEET.exec(t.text);
  const body = decode(rt ? rt[2]! : t.text).trim();
  return {
    externalId: t.tweetId,
    accountId: account.id,
    timelineUsername: account.username,
    isRetweet: Boolean(rt),
    retweetedExternalId: rt ? `legacy-rt:${sha256(`${rt[1]!.toLowerCase()}\n${body}`).slice(0, 32)}` : null,
    inReplyToExternalId: null,
    author: rt ? rt[1]! : account.username,
    body: body || null,
    // A retweet's own page (X redirects it to the original); we do not know the original's id.
    url: `https://x.com/${account.username}/status/${t.tweetId}`,
    lang: null,
    publishedAt: legacyTime(t.createdAt),
    collectedAt: importedAt,
  };
}

export interface LegacyOptions {
  source: LegacySource;
  from: Date;
  to: Date;
  pageSize?: number;
  pauseMs?: number; // between pages: the old database is shared with other tools
  log?: (message: string) => void;
}

export interface LegacyResult {
  scanned: number; // old rows read
  inRange: number; // of them, created in [from, to)
  retweets: number; // of those in range
  unknownAccount: number; // in range, but from an account we do not follow: not imported
  unknownNames: string[]; // some of them
  inserted: number; // new rows
  alreadyThere: number; // in range, known account, but already stored (the live collector had it)
}

export async function runLegacyImport(opts: LegacyOptions): Promise<LegacyResult> {
  const log = opts.log ?? (() => {});
  const pageSize = opts.pageSize ?? 5000;
  const result: LegacyResult = {
    scanned: 0,
    inRange: 0,
    retweets: 0,
    unknownAccount: 0,
    unknownNames: [],
    inserted: 0,
    alreadyThere: 0,
  };
  const importedAt = new Date();

  const accounts = new Map(
    (await db.select({ id: twitterAccounts.id, username: twitterAccounts.username }).from(twitterAccounts)).map((a) => [
      a.username.toLowerCase(),
      a,
    ]),
  );
  const unknown = new Set<string>();
  let after = await opts.source.findStartId(opts.from);
  log(`starting after old id ${after}`);

  for (let pageNo = 1; ; pageNo++) {
    const rows = await opts.source.page(after, pageSize);
    if (!rows.length) break;
    after = rows[rows.length - 1]!.id;
    result.scanned += rows.length;

    const batch: TweetRow[] = [];
    const seen = new Set<string>();
    for (const t of rows) {
      const when = legacyTime(t.createdAt);
      if (!(when >= opts.from && when < opts.to)) continue;
      result.inRange++;
      const account = accounts.get(t.username.toLowerCase());
      if (!account) {
        result.unknownAccount++;
        unknown.add(t.username);
        continue;
      }
      if (seen.has(t.tweetId)) continue;
      seen.add(t.tweetId);
      const row = toLegacyRow(t, account, importedAt);
      if (row.isRetweet) result.retweets++;
      batch.push(row);
    }
    if (batch.length) {
      const stored = await db
        .insert(tweets)
        .values(batch)
        .onConflictDoNothing({ target: tweets.externalId })
        .returning({ id: tweets.id });
      result.inserted += stored.length;
      result.alreadyThere += batch.length - stored.length;
    }
    log(`page ${pageNo}: ${result.scanned} read · ${result.inRange} in range · ${result.inserted} new saved`);
    if (rows.length < pageSize) break;
    if (opts.pauseMs) await new Promise((r) => setTimeout(r, opts.pauseMs));
  }
  result.unknownNames = [...unknown].slice(0, 8);
  return result;
}
