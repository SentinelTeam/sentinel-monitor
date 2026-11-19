import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, pgTable, smallint, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { runs } from './runs';
import { chanPosts, forumComments, newsArticles, redditComments, redditPosts, tweets } from './sources';

// ── item labels ─────────────────────────────────────────────────────────

// The triage verdict on one item (analysis pipeline, stage 3). Every item that passes the rules
// gets one per run that sees it; a later run with a better prompt can label it again.
export const itemLabels = pgTable(
  'item_labels',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
    redditPostId: bigint('reddit_post_id', { mode: 'number' }).references(() => redditPosts.id),
    redditCommentId: bigint('reddit_comment_id', { mode: 'number' }).references(() => redditComments.id),
    tweetId: bigint('tweet_id', { mode: 'number' }).references(() => tweets.id),
    newsArticleId: bigint('news_article_id', { mode: 'number' }).references(() => newsArticles.id),
    chanPostId: bigint('chan_post_id', { mode: 'number' }).references(() => chanPosts.id),
    forumCommentId: bigint('forum_comment_id', { mode: 'number' }).references(() => forumComments.id),
    relevant: boolean('relevant').notNull(),
    score: smallint('score').notNull(), // 1–10
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'`),
    reason: text('reason').notNull(),
    model: text('model').notNull(),
    labeledAt: timestamp('labeled_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'item_labels_exactly_one_item',
      sql`num_nonnulls(${t.redditPostId}, ${t.redditCommentId}, ${t.tweetId}, ${t.newsArticleId}, ${t.chanPostId}, ${t.forumCommentId}) = 1`,
    ),
    check('item_labels_score_range', sql`${t.score} BETWEEN 1 AND 10`),
    uniqueIndex('item_labels_reddit_post_run_key').on(t.redditPostId, t.runId),
    uniqueIndex('item_labels_reddit_comment_run_key').on(t.redditCommentId, t.runId),
    uniqueIndex('item_labels_tweet_run_key').on(t.tweetId, t.runId),
    uniqueIndex('item_labels_news_article_run_key').on(t.newsArticleId, t.runId),
    uniqueIndex('item_labels_chan_post_run_key').on(t.chanPostId, t.runId),
    uniqueIndex('item_labels_forum_comment_run_key').on(t.forumCommentId, t.runId),
    index('item_labels_run_relevant_idx').on(t.runId, t.relevant),
  ],
);
