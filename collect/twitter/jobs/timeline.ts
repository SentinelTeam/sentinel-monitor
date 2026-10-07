// Timeline job: page back through an account's timeline until a tweet we already have, store what's new.
import { db } from '../../../store/db';
import { tweets } from '../../../store/schema';
import { chunk } from '../../_shared/util';
import type { TwitterClient } from '../client';
import { AccountNotFound, type Claimed, type JobResult } from '../scheduler';
import { idOf, toTweetRow, type ApiTweet } from '../timeline';

const MAX_PAGES = 5;
// Older tweets are outside the window we collect (collect/README.md, "Adding a collector"). They show up on the
// first poll of a quiet account, whose newest 20 tweets can be months old.
const MAX_AGE_MS = 7 * 86_400_000;

export async function pollTimeline(api: TwitterClient, account: Claimed, now: Date): Promise<JobResult> {
  const known = account.newestTweetId === null ? null : BigInt(account.newestTweetId);
  // First poll of an account: one page as a baseline, not a backfill.
  const maxPages = known === null ? 1 : MAX_PAGES;

  const seen: ApiTweet[] = [];
  let userId: string | null = null;
  let cursor: string | undefined;
  let pages = 0;
  let reachedKnown = false;
  while (pages < maxPages) {
    const page = await api.timeline(account.username, cursor);
    pages++;
    if (!page) throw new AccountNotFound(`no timeline for @${account.username}`);
    userId ??= page.user?.rest_id ?? null;
    // Some entries come back with no id (placeholders for unavailable tweets): nothing to store.
    // A retweet is only usable if its original has an author too (toTweetRow reads it).
    const entries = (page.timeline ?? []).filter(
      (t) => t.tweet_id && t.created_at && t.author?.screen_name && (!t.retweeted_tweet || t.retweeted_tweet.author?.screen_name),
    );
    seen.push(...entries);
    if (known !== null && entries.some((t) => idOf(t) <= known)) {
      reachedKnown = true;
      break;
    }
    cursor = page.next_cursor;
    if (!cursor || entries.length === 0) break;
  }

  const fresh = known === null ? seen : seen.filter((t) => idOf(t) > known);
  const inserted = await saveTweets(fresh, account, now);
  const newest = seen.reduce<bigint | null>((max, t) => (max === null || idOf(t) > max ? idOf(t) : max), known);
  return {
    newItems: inserted,
    requests: pages,
    truncated: known !== null && !reachedKnown && pages === maxPages,
    baseline: known === null,
    newestTweetId: newest === null ? null : newest.toString(),
    userId,
    detail: `${pages} page${pages === 1 ? '' : 's'}`,
  };
}

// Insert new tweets; a tweet already stored is left alone. Returns how many rows were new.
async function saveTweets(entries: ApiTweet[], account: Claimed, now: Date): Promise<number> {
  let inserted = 0;
  // Pages overlap when a timeline moves while we page through it; keep one copy of each tweet.
  const unique = [...new Map(entries.map((t) => [t.tweet_id, t])).values()];
  const cutoff = now.getTime() - MAX_AGE_MS;
  // No text at all means an unavailable tweet: nothing to analyze.
  const rows = unique.map((t) => toTweetRow(t, account, now)).filter((r) => r.body && r.publishedAt!.getTime() >= cutoff);
  for (const batch of chunk(rows, 500)) {
    const result = await db
      .insert(tweets)
      .values(batch)
      .onConflictDoNothing({ target: tweets.externalId })
      .returning({ id: tweets.id });
    inserted += result.length;
  }
  return inserted;
}
