// The parts of twitter-api45's timeline JSON we read, and how a timeline entry becomes a row.
import type { tweets } from '../../store/schema';

export interface ApiTweet {
  tweet_id: string;
  created_at: string; // "Sun Oct 04 20:19:39 +0000 2026"
  text: string | null; // HTML-escaped (&amp; &lt; &gt;); on a retweet cut at 140 chars as "RT @x: …". Sometimes null on retweeted_tweet
  lang?: string;
  reply_to?: string; // id of the tweet this replies to
  conversation_id?: string;
  entities?: { urls?: { url: string; expanded_url: string }[] };
  author: { rest_id: string; screen_name: string };
  retweeted_tweet?: ApiTweet; // the original, with its full text and real author
}

export interface Timeline {
  status?: string; // "ok"
  user?: { rest_id: string; profile: string; status: string };
  pinned?: ApiTweet; // not part of `timeline`; usually old, so we skip it
  timeline?: ApiTweet[]; // 20 per page, newest first (a reply can sit next to its thread)
  next_cursor?: string;
}

export type TweetRow = typeof tweets.$inferInsert;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>' };

// Plain text: t.co links replaced by the links they point to, HTML entities decoded.
function textOf(t: ApiTweet): string | null {
  if (typeof t.text !== 'string') return null;
  let text = t.text;
  for (const u of t.entities?.urls ?? []) if (u.url && u.expanded_url) text = text.replaceAll(u.url, u.expanded_url);
  return text.replace(/&(amp|lt|gt);/g, (_, name: string) => ENTITIES[name]!).trim();
}

// A retweet's text: the original's in full, or, when the API leaves that out, the retweet's own
// (possibly cut at 140 chars) without its "RT @x: " prefix.
const bodyOf = (t: ApiTweet) =>
  (t.retweeted_tweet && textOf(t.retweeted_tweet)) ?? textOf(t)?.replace(/^RT @\w+: /, '') ?? null;

// Tweet ids are 64-bit snowflakes that grow over time; compare them as BigInt, never as numbers.
export const idOf = (t: ApiTweet) => BigInt(t.tweet_id);

// When the tweet was posted. created_at is sometimes missing or the epoch (on unavailable tweets);
// the snowflake id carries the time too: milliseconds since Twitter's epoch in its top 42 bits.
export function publishedAtOf(t: ApiTweet): Date {
  const date = new Date(t.created_at);
  if (date.getFullYear() >= 2006) return date;
  return new Date(Number((idOf(t) >> 22n) + 1288834974657n));
}

export function toTweetRow(t: ApiTweet, account: { id: number; username: string }, now: Date): TweetRow {
  const original = t.retweeted_tweet ?? t;
  const published = publishedAtOf(t);
  return {
    externalId: t.tweet_id,
    accountId: account.id,
    timelineUsername: account.username,
    isRetweet: Boolean(t.retweeted_tweet),
    retweetedExternalId: t.retweeted_tweet?.tweet_id ?? null,
    inReplyToExternalId: t.reply_to ?? null,
    author: original.author.screen_name,
    body: bodyOf(t),
    url: `https://x.com/${original.author.screen_name}/status/${original.tweet_id}`,
    lang: original.lang ?? null,
    publishedAt: published > now ? now : published,
    collectedAt: now,
  };
}
