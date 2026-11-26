// The shapes of /twitter: the accounts and lists we follow, and the asks over the tweets of a list.
import { z } from 'zod';
import { Count, Time } from '../lib/schemas';

// settings: the Twitter accounts and lists we follow

export const TwitterAccount = z.strictObject({
  username: z.string(), // without @, as Twitter spells it
  lists: z.array(z.string()), // sorted
  tier: z.number().int().min(0).max(2), // 0 = checked every few minutes … 2 = at most once a day
  status: z.enum(['active', 'paused', 'not_found']),
  nextPollAt: Time, // when it is checked next (a paused or not_found account is not)
  intervalSeconds: Count, // the pause between checks now; it adapts to how much the account posts
  lastError: z.string().nullable(), // why the last check failed, if it did
});
export const TwitterAccountList = z.strictObject({ accounts: z.array(TwitterAccount) });

export const TwitterList = z.strictObject({
  name: z.string(),
  count: Count,
  tier: z.number().int().min(0).max(2), // what an account is checked at because of this list alone
  members: z.array(z.string()),
});
export const TwitterListList = z.strictObject({ lists: z.array(TwitterList) });

// POST /twitter/accounts
export const TwitterAddResult = z.strictObject({
  added: z.array(z.string()), // new accounts
  existing: z.array(z.string()), // already followed (they only gain the list, if one was given)
  invalid: z.array(z.string()), // what could not be read as a username, as typed
});
// PUT /twitter/lists/:name
export const TwitterReplaceResult = z.strictObject({
  added: z.array(z.string()), // not followed before, followed now
  joined: z.array(z.string()), // followed, now in the list
  left: z.array(z.string()), // were in the list, no longer (still followed)
});

export type TwitterAccount = z.infer<typeof TwitterAccount>;
export type TwitterList = z.infer<typeof TwitterList>;
export type TwitterAddResult = z.infer<typeof TwitterAddResult>;
export type TwitterReplaceResult = z.infer<typeof TwitterReplaceResult>;

// asks: a question put to the tweets of a list (analyze/steps/ask.ts, docs/designs/twitter-ask.md)

export const AskStatus = z.enum(['queued', 'filtering', 'summarizing', 'done', 'failed', 'cancelled']);

export const TwitterAskSummary = z.strictObject({
  id: z.number().int(),
  createdAt: Time,
  filterQuestion: z.string(),
  summaryQuestion: z.string(),
  list: z.string().nullable(),
  usernames: z.array(z.string()),
  windowStart: Time,
  windowEnd: Time,
  status: AskStatus,
  total: Count, // distinct tweets in the ask (a retweet counts as its original)
  processed: Count, // judged so far
  passed: Count,
  estimateUsd: z.number(),
  costUsd: z.number(),
  error: z.string().nullable(),
});

// A tweet the filter let through, with the reason it gave.
export const TwitterAskMatch = z.strictObject({
  key: z.string(), // "t123": what the summary cites
  account: z.string(),
  author: z.string().nullable(),
  body: z.string().nullable(),
  url: z.string().nullable(),
  publishedAt: Time,
  reason: z.string().nullable(),
});

export const TwitterAskResult = z.strictObject({
  summary: z.string(), // paragraphs; "[t123]" marks the tweet behind a sentence
  used: Count, // tweets the summary was written from (the newest that passed, at most 400)
  passed: Count,
  sources: z.array(
    z.strictObject({
      key: z.string(),
      account: z.string(),
      url: z.string().nullable(),
      publishedAt: Time,
      text: z.string(),
    }),
  ),
});

export const TwitterAsk = z.strictObject({
  ...TwitterAskSummary.shape,
  result: TwitterAskResult.nullable(),
  matches: z.array(TwitterAskMatch), // the newest 100 that passed so far
});
export const TwitterAskList = z.strictObject({ asks: z.array(TwitterAskSummary) });
export const TwitterAskCreated = z.strictObject({ id: z.number().int(), total: Count, estimateUsd: z.number() });

export type TwitterAskSummary = z.infer<typeof TwitterAskSummary>;
export type TwitterAsk = z.infer<typeof TwitterAsk>;
