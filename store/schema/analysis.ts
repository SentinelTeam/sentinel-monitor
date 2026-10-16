import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, numeric, pgTable, smallint, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { digests } from './digests';
import { chanPosts, newsArticles, redditComments, redditPosts, tweets } from './sources';

// ── analysis: one row per item, and where that item is ──────────────────

// The states an item moves through (docs/designs/analysis-pipeline.md).
export const ITEM_STATES = ['skipped', 'pending_1', 'rejected_1', 'pending_2', 'rejected_2', 'ready', 'reported', 'failed'] as const;
export type ItemState = (typeof ITEM_STATES)[number];

// Every item analysis knows about, with its state, the output of each stage and the lease of the worker that
// has it. Holds identity and state, NOT the item's text: that stays in the source table and is read by a join
// when a batch is claimed. Replaces the old analyzable_items view, which nothing read.
export const analyzableItems = pgTable(
  'analyzable_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kind: text('kind').notNull(), // news_article | reddit_post | reddit_comment | tweet | chan_post
    // The item: an exclusive arc, as in item_labels and story_items.
    newsArticleId: bigint('news_article_id', { mode: 'number' }).references(() => newsArticles.id),
    redditPostId: bigint('reddit_post_id', { mode: 'number' }).references(() => redditPosts.id),
    redditCommentId: bigint('reddit_comment_id', { mode: 'number' }).references(() => redditComments.id),
    tweetId: bigint('tweet_id', { mode: 'number' }).references(() => tweets.id),
    // A 4chan post, the first of its thread or a reply: both are items, a reply is judged with its thread as context.
    chanPostId: bigint('chan_post_id', { mode: 'number' }).references(() => chanPosts.id),

    state: text('state').notNull().default('pending_1'),
    skipReason: text('skip_reason'),

    // Stage 1: cheap triage.
    relevant: boolean('relevant'),
    score1: smallint('score_1'), // 1–10
    scopes: text('scopes').array().notNull().default(sql`'{}'`),
    reason1: text('reason_1'),
    model1: text('model_1'),
    prompt1: text('prompt_1'),

    // Stage 2: the full text, a stronger model.
    summary: text('summary'),
    importance: smallint('importance'), // 1–10
    reason2: text('reason_2'),
    model2: text('model_2'),
    prompt2: text('prompt_2'),
    textChars: integer('text_chars'), // how much of the item the model saw

    reportId: bigint('report_id', { mode: 'number' }).references(() => digests.id),

    // Work bookkeeping. A worker owns the item while lease_expires_at is in the future.
    attempts: smallint('attempts').notNull().default(0), // bad answers; the provider failing does not count
    lastError: text('last_error'),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    enqueuedAt: timestamp('enqueued_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('analyzable_items_exactly_one_item', sql`num_nonnulls(${t.newsArticleId}, ${t.redditPostId}, ${t.redditCommentId}, ${t.tweetId}, ${t.chanPostId}) = 1`),
    check('analyzable_items_state', sql`${t.state} IN ('skipped','pending_1','rejected_1','pending_2','rejected_2','ready','reported','failed')`),
    check('analyzable_items_score_1_range', sql`${t.score1} BETWEEN 1 AND 10`),
    check('analyzable_items_importance_range', sql`${t.importance} BETWEEN 1 AND 10`),
    uniqueIndex('analyzable_items_news_article_key').on(t.newsArticleId),
    uniqueIndex('analyzable_items_reddit_post_key').on(t.redditPostId),
    uniqueIndex('analyzable_items_reddit_comment_key').on(t.redditCommentId),
    uniqueIndex('analyzable_items_tweet_key').on(t.tweetId),
    uniqueIndex('analyzable_items_chan_post_key').on(t.chanPostId),
    // What a worker looks for: items in a state, of one kind, newest first.
    index('analyzable_items_claim_idx').on(t.state, t.kind, t.enqueuedAt),
    index('analyzable_items_report_idx').on(t.reportId),
  ],
);

// A named lease, for work there must be only one of at a time (the daily report).
export const analysisLeases = pgTable('analysis_leases', {
  name: text('name').primaryKey(),
  owner: text('owner').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

// One row per LLM call: the daily cost cap is the sum of today's rows.
export const llmSpend = pgTable(
  'llm_spend',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    stage: text('stage').notNull(), // stage1 | stage2 | report
    model: text('model').notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
  },
  (t) => [index('llm_spend_at_idx').on(t.at)],
);
