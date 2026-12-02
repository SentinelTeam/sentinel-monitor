import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { coreColumns } from './_shared';

// ── reddit ──────────────────────────────────────────────────────────────

export const redditSubredditStatus = pgEnum('reddit_subreddit_status', [
  'candidate', // discovered, not polled yet
  'active', // polled on schedule
  'sampled', // posts only, about once a day, for the "Possibly new" flag (docs/designs/unwatched-subreddits.md); never comments
  'paused', // stopped by hand
  'private', // Reddit returns 403
  'banned', // Reddit returns 404 or "banned"
]);

// Every subreddit we know about, and when it is next polled. See collect/reddit/README.md.
export const redditSubreddits = pgTable(
  'reddit_subreddits',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(), // lowercase, without r/
    tier: smallint('tier').notNull().default(3), // 0 = near real time … 3 = long tail
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'`), // ai | country:IN | region | city
    status: redditSubredditStatus('status').notNull().default('candidate'),
    subscribers: integer('subscribers'),
    over18: boolean('over18'),
    lang: text('lang'),
    discoveredVia: text('discovered_via').notNull(), // legacy-import | seed-file | search | sidebar | ...
    discoveredAt: timestamp('discovered_at', { withTimezone: true }).notNull().defaultNow(),
    // Scheduling. Any worker can take any subreddit: a worker claims a job by setting its
    // *_claimed_until lease, and a crashed worker's lease simply expires.
    postsIntervalSeconds: integer('posts_interval_seconds'),
    nextPostsAt: timestamp('next_posts_at', { withTimezone: true }),
    postsClaimedUntil: timestamp('posts_claimed_until', { withTimezone: true }),
    commentsIntervalSeconds: integer('comments_interval_seconds'),
    nextCommentsAt: timestamp('next_comments_at', { withTimezone: true }),
    commentsClaimedUntil: timestamp('comments_claimed_until', { withTimezone: true }),
    consecutiveErrors: integer('consecutive_errors').notNull().default(0),
    lastError: text('last_error'),
    // The publication time of the newest comment we have of this subreddit: where the comments job stops paging back. Kept here because
    // working it out reads every comment of every post of the subreddit. Null: not worked out yet (the job does it once), or no comment yet.
    newestCommentAt: timestamp('newest_comment_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('reddit_subreddits_name_key').on(t.name),
    // "the subreddits of a country" (scopes @> ..., = ANY(scopes)): without it each such question reads the whole table.
    index('reddit_subreddits_scopes_idx').using('gin', t.scopes),
    index('reddit_subreddits_next_posts_idx').on(t.status, t.nextPostsAt),
    index('reddit_subreddits_next_comments_idx').on(t.status, t.nextCommentsAt),
    check('reddit_subreddits_tier_range', sql`${t.tier} BETWEEN 0 AND 3`),
  ],
);

export const redditPosts = pgTable(
  'reddit_posts',
  {
    ...coreColumns(),
    subredditId: bigint('subreddit_id', { mode: 'number' })
      .notNull()
      .references(() => redditSubreddits.id),
    title: text('title').notNull(),
    permalink: text('permalink').notNull(),
    contentHash: text('content_hash').notNull(),
  },
  (t) => [
    uniqueIndex('reddit_posts_external_id_key').on(t.externalId),
    index('reddit_posts_subreddit_published_idx').on(t.subredditId, t.publishedAt),
    index('reddit_posts_published_at_idx').on(t.publishedAt),
    index('reddit_posts_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

// Score and comment counts over time. The post's content lives once in reddit_posts.
export const redditPostSnapshots = pgTable(
  'reddit_post_snapshots',
  {
    postId: bigint('post_id', { mode: 'number' })
      .notNull()
      .references(() => redditPosts.id, { onDelete: 'cascade' }),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    score: integer('score'),
    numComments: integer('num_comments'),
    upvoteRatio: real('upvote_ratio'),
    contentHash: text('content_hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.observedAt] })],
);

export const redditComments = pgTable(
  'reddit_comments',
  {
    ...coreColumns(),
    postId: bigint('post_id', { mode: 'number' })
      .notNull()
      .references(() => redditPosts.id, { onDelete: 'cascade' }),
    // Reddit's parent fullname: t3_<id> when replying to the post, t1_<id> when replying to a comment.
    parentExternalId: text('parent_external_id').notNull(),
    contentHash: text('content_hash').notNull(),
  },
  (t) => [
    uniqueIndex('reddit_comments_external_id_key').on(t.externalId),
    index('reddit_comments_post_id_idx').on(t.postId),
    index('reddit_comments_parent_idx').on(t.parentExternalId),
    index('reddit_comments_published_at_idx').on(t.publishedAt),
    index('reddit_comments_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

export const redditCommentSnapshots = pgTable(
  'reddit_comment_snapshots',
  {
    commentId: bigint('comment_id', { mode: 'number' })
      .notNull()
      .references(() => redditComments.id, { onDelete: 'cascade' }),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    score: integer('score'),
    contentHash: text('content_hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.observedAt] })],
);

// ── twitter ─────────────────────────────────────────────────────────────

export const twitterAccountStatus = pgEnum('twitter_account_status', [
  'active', // polled on schedule
  'paused', // stopped by hand
  'not_found', // the API returns nothing for the username: renamed, suspended or deleted
]);

// Every account we follow, and when it is next polled. See collect/twitter/README.md.
export const twitterAccounts = pgTable(
  'twitter_accounts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    username: text('username').notNull(), // as Twitter spells it, without @
    userId: text('user_id'), // Twitter's rest_id, filled on the first poll; survives renames
    lists: text('lists')
      .array()
      .notNull()
      .default(sql`'{}'`), // legacy list names: signal, osint, ai-more-dakka, ...
    tier: smallint('tier').notNull().default(2), // 0 = near real time … 2 = wide coverage
    status: twitterAccountStatus('status').notNull().default('active'),
    addedVia: text('added_via').notNull(), // legacy-import | ...
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    // Scheduling, as in reddit_subreddits: a worker claims an account by setting claimed_until.
    intervalSeconds: integer('interval_seconds').notNull(),
    nextPollAt: timestamp('next_poll_at', { withTimezone: true }).notNull(),
    claimedUntil: timestamp('claimed_until', { withTimezone: true }),
    newestTweetId: text('newest_tweet_id'), // highest tweet id seen on this timeline; paging stops there
    consecutiveErrors: integer('consecutive_errors').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    uniqueIndex('twitter_accounts_username_key').on(sql`lower(${t.username})`),
    index('twitter_accounts_next_poll_idx').on(t.status, t.nextPollAt),
    check('twitter_accounts_tier_range', sql`${t.tier} BETWEEN 0 AND 2`),
  ],
);

// One row per timeline entry. On a retweet, `author`, `body` and `url` are the original tweet's;
// external_id and published_at are the retweet's, so a retweet by two accounts is two rows.
export const tweets = pgTable(
  'tweets',
  {
    ...coreColumns(),
    accountId: bigint('account_id', { mode: 'number' })
      .notNull()
      .references(() => twitterAccounts.id),
    // The account whose timeline we fetched, as spelled at the time. `author` is who wrote the tweet.
    timelineUsername: text('timeline_username').notNull(),
    isRetweet: boolean('is_retweet').notNull(),
    retweetedExternalId: text('retweeted_external_id'), // the original tweet, on retweets
    inReplyToExternalId: text('in_reply_to_external_id'),
    lang: text('lang'), // Twitter's guess: en, es, zh, ... (und when unsure)
  },
  (t) => [
    uniqueIndex('tweets_external_id_key').on(t.externalId),
    index('tweets_account_published_idx').on(t.accountId, t.publishedAt),
    index('tweets_published_at_idx').on(t.publishedAt),
    // The original of a tweet (itself, or what it retweets): what enqueue looks up to queue several retweets of one tweet once.
    index('tweets_original_idx').on(sql`(coalesce(${t.retweetedExternalId}, ${t.externalId}))`),
    index('tweets_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

// ── news ────────────────────────────────────────────────────────────────

export const newsArticles = pgTable(
  'news_articles',
  {
    ...coreColumns(),
    origin: text('origin').notNull(), // gdelt | galerts | hn | arxiv | rss:<feed> | cnn | ...
    title: text('title').notNull(),
    lang: text('lang'),
    feedTags: text('feed_tags')
      .array()
      .notNull()
      .default(sql`'{}'`),
    // Article text (collect/news_text): 'pending' until the text service has looked at the row, then
    // 'fetched' (body replaced by the page's text), 'kept' (body already long enough) or 'failed'
    // (body stays as the collector wrote it). Analysis skips 'pending' rows, so they are triaged on text.
    textStatus: text('text_status').notNull().default('pending'),
    textReadyAt: timestamp('text_ready_at', { withTimezone: true }), // when textStatus left 'pending'
    // Why the text service marked the row 'failed' ("HTTP 403", "video or social page", "text too short"): null otherwise, and on rows
    // that failed before this was stored. So the failures can be counted by cause and by feed.
    textError: text('text_error'),
  },
  (t) => [
    index('news_articles_text_pending_idx')
      .on(t.collectedAt)
      .where(sql`text_status = 'pending'`),
    // external_id is only unique within an origin (an HN objectID, an arXiv id, a url hash...).
    uniqueIndex('news_articles_origin_external_id_key').on(t.origin, t.externalId),
    index('news_articles_url_idx').on(t.url), // cross-origin dedup
    index('news_articles_published_at_idx').on(t.publishedAt),
    // What enqueue reads on every pass: the articles collected in the last days (analyze/items.ts).
    index('news_articles_collected_at_idx').on(t.collectedAt),
    index('news_articles_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

// A row ready to insert into news_articles. Every news collector produces these.
export type NewsArticleInsert = typeof newsArticles.$inferInsert;

// ── forums (LessWrong, EA Forum) ────────────────────────────────────────

// The comments of the forums built on ForumMagnum (collect/forums). Their posts are `news_articles` rows (origin `lesswrong` or
// `ea-forum`, external_id = the forum's post id); a comment points at its post here, as a Reddit comment does.
// external_id is the forum's comment id, which is unique across forums (random 17-character ids).
export const forumComments = pgTable(
  'forum_comments',
  {
    ...coreColumns(),
    postId: bigint('post_id', { mode: 'number' })
      .notNull()
      .references(() => newsArticles.id, { onDelete: 'cascade' }),
    parentExternalId: text('parent_external_id'), // the comment replied to; null on a top-level comment
    score: integer('score'), // the forum's karma when we first stored the comment (not refreshed)
  },
  (t) => [
    uniqueIndex('forum_comments_external_id_key').on(t.externalId),
    index('forum_comments_post_id_idx').on(t.postId),
    index('forum_comments_published_at_idx').on(t.publishedAt),
    index('forum_comments_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

export type ForumCommentInsert = typeof forumComments.$inferInsert;

// ── 4chan ───────────────────────────────────────────────────────────────

// Anonymous: author stays null. Like dredge4us, nothing an image URL could be built from.
export const chanPosts = pgTable(
  'chan_posts',
  {
    ...coreColumns(), // external_id = '<board>/<post_no>'
    board: text('board').notNull(),
    threadNo: bigint('thread_no', { mode: 'number' }).notNull(),
    postNo: bigint('post_no', { mode: 'number' }).notNull(), // the post's number on its board (external_id has it as text); grows with time
    isOp: boolean('is_op').notNull(),
    threadSubject: text('thread_subject'),
  },
  (t) => [
    uniqueIndex('chan_posts_external_id_key').on(t.externalId),
    // "the newest post we have of this thread", for the live tier: an index-only read of max(post_no) per thread.
    index('chan_posts_thread_idx').on(t.board, t.threadNo, t.postNo),
    index('chan_posts_published_at_idx').on(t.publishedAt),
    index('chan_posts_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

// One row per 4chan thread the collector (collect/chan) has decided about, so it never decides twice. A thread is read once, when
// 4chan archives it; `chan_posts` holds what was said, this table holds what was handled. It is not a foreign key target: a
// `baseline` or `gone` thread has no posts at all.
//   fetched   the whole thread was read and its posts stored
//   gone      the thread was archived but its page was already a 404 (deleted or pruned before we asked); not asked again
//   baseline  already in the board's archive list when the collector first saw the board; skipped on purpose, so that starting
//             the collector does not mean reading the history (forward only)
export const chanThreads = pgTable(
  'chan_threads',
  {
    board: text('board').notNull(),
    threadNo: bigint('thread_no', { mode: 'number' }).notNull(), // the number of its first post
    status: text('status').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.board, t.threadNo] }),
    check('chan_threads_status', sql`${t.status} IN ('fetched', 'gone', 'baseline')`),
    index('chan_threads_seen_at_idx').on(t.seenAt),
  ],
);
