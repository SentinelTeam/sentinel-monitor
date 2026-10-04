import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgEnum, pgTable, primaryKey, real, smallint, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { coreColumns } from './_shared';

// ── reddit ──────────────────────────────────────────────────────────────

export const redditSubredditStatus = pgEnum('reddit_subreddit_status', [
  'candidate', // discovered, not polled yet
  'active', // polled on schedule
  'paused', // stopped by hand
  'private', // Reddit returns 403
  'banned', // Reddit returns 404 or "banned"
]);

// Every subreddit we know about, and when it is next polled. See docs/reddit-collector.md.
export const redditSubreddits = pgTable(
  'reddit_subreddits',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(), // lowercase, without r/
    tier: smallint('tier').notNull().default(3), // 0 = near real time … 3 = long tail
    scopes: text('scopes').array().notNull().default(sql`'{}'`), // ai | country:IN | region | city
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
  },
  (t) => [
    uniqueIndex('reddit_subreddits_name_key').on(t.name),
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

export const tweets = pgTable(
  'tweets',
  {
    ...coreColumns(),
    // The account whose timeline we fetched. `author` is the real author (differs on retweets).
    timelineUsername: text('timeline_username').notNull(),
    isRetweet: boolean('is_retweet').notNull(),
  },
  (t) => [
    uniqueIndex('tweets_external_id_key').on(t.externalId),
    index('tweets_published_at_idx').on(t.publishedAt),
    index('tweets_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

// ── traditional news ────────────────────────────────────────────────────

export const newsArticles = pgTable(
  'news_articles',
  {
    ...coreColumns(),
    origin: text('origin').notNull(), // gdelt | galerts | hn | arxiv | rss:<feed> | cnn | ...
    title: text('title').notNull(),
    lang: text('lang'),
    feedTags: text('feed_tags').array().notNull().default(sql`'{}'`),
  },
  (t) => [
    // external_id is only unique within an origin (an HN objectID, an arXiv id, a url hash...).
    uniqueIndex('news_articles_origin_external_id_key').on(t.origin, t.externalId),
    index('news_articles_url_idx').on(t.url), // cross-origin dedup
    index('news_articles_published_at_idx').on(t.publishedAt),
    index('news_articles_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);

// ── 4chan ───────────────────────────────────────────────────────────────

// Anonymous: author stays null. Like dredge4us, nothing an image URL could be built from.
export const chanPosts = pgTable(
  'chan_posts',
  {
    ...coreColumns(), // external_id = '<board>/<post_no>'
    board: text('board').notNull(),
    threadNo: bigint('thread_no', { mode: 'number' }).notNull(),
    isOp: boolean('is_op').notNull(),
    threadSubject: text('thread_subject'),
  },
  (t) => [
    uniqueIndex('chan_posts_external_id_key').on(t.externalId),
    index('chan_posts_published_at_idx').on(t.publishedAt),
    index('chan_posts_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
  ],
);
