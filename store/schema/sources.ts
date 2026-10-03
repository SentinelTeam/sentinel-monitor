import { sql } from 'drizzle-orm';
import { bigint, boolean, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { coreColumns } from './_shared';

// ── reddit ──────────────────────────────────────────────────────────────

export const redditPosts = pgTable(
  'reddit_posts',
  {
    ...coreColumns(),
    subreddit: text('subreddit').notNull(),
    title: text('title').notNull(),
    permalink: text('permalink').notNull(),
    contentHash: text('content_hash').notNull(),
  },
  (t) => [
    uniqueIndex('reddit_posts_external_id_key').on(t.externalId),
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
    contentHash: text('content_hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.observedAt] })],
);

// No parent_external_id yet: reddit's collector drops ParentID today, and a column
// without a writer stays out of the schema. Add it when the collector keeps it.
export const redditComments = pgTable(
  'reddit_comments',
  {
    ...coreColumns(),
    postId: bigint('post_id', { mode: 'number' })
      .notNull()
      .references(() => redditPosts.id, { onDelete: 'cascade' }),
    depth: integer('depth'),
    contentHash: text('content_hash').notNull(),
  },
  (t) => [
    uniqueIndex('reddit_comments_external_id_key').on(t.externalId),
    index('reddit_comments_post_id_idx').on(t.postId),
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
