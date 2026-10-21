import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';
import { EMBEDDING_DIMENSIONS } from './_shared';
import { runs } from './runs';
import { redditPosts, redditComments, tweets, newsArticles, chanPosts } from './sources';

// ── stories ─────────────────────────────────────────────────────────────

export const storyStatus = pgEnum('story_status', ['open', 'closed']);

// A development tracked across days. Items attach to it run after run.
export const stories = pgTable(
  'stories',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    title: text('title').notNull(),
    summary: text('summary'),
    // Is this story noise at all? Judged once, when the story is born. null = not judged yet.
    // How much it matters to each desk lives in story_scopes.relevance.
    relevant: boolean('relevant'),
    status: storyStatus('status').notNull().default('open'),
    // Created on the very first run, so it doesn't show up as NEW.
    isBaseline: boolean('is_baseline').notNull().default(false),
    firstSeen: timestamp('first_seen', { withTimezone: true }).notNull(), // earliest attached item's published_at
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull(),
    centroid: vector('centroid', { dimensions: EMBEDDING_DIMENSIONS }), // used to match new items
    createdRunId: bigint('created_run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
    mergedInto: bigint('merged_into', { mode: 'number' }).references((): AnyPgColumn => stories.id),
  },
  (t) => [
    index('stories_status_last_seen_idx').on(t.status, t.lastSeen),
    index('stories_centroid_idx').using('hnsw', t.centroid.op('vector_cosine_ops')),
  ],
);

// Which desks see a story, and how each desk sees it. One story can belong to several scopes.
export const storyScopes = pgTable(
  'story_scopes',
  {
    storyId: bigint('story_id', { mode: 'number' })
      .references(() => stories.id)
      .notNull(),
    scope: text('scope').notNull(), // country:CN | ai | global-risk | ...
    dossier: text('dossier'),
    ref: text('ref'), // analyst-facing id, e.g. CN-MIL-0412
    relevance: smallint('relevance').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(), // "NEW for this desk" is measured from here
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.storyId, t.scope] }),
    uniqueIndex('story_scopes_ref_key').on(t.ref),
    index('story_scopes_scope_added_at_idx').on(t.scope, t.addedAt),
    check('story_scopes_relevance_range', sql`${t.relevance} BETWEEN 1 AND 10`),
  ],
);

// ── story items: the hub ────────────────────────────────────────────────

export const itemKind = pgEnum('item_kind', ['evidence', 'restatement']);

// One item attached to one story. Exactly one of the five item columns is set (exclusive arc).
// Unique per (item, story): an item may belong to several stories (e.g. a news roundup).
// If we decide on "one story per item", make the five unique indexes item-only.
export const storyItems = pgTable(
  'story_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    storyId: bigint('story_id', { mode: 'number' })
      .references(() => stories.id)
      .notNull(),
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
    redditPostId: bigint('reddit_post_id', { mode: 'number' }).references(() => redditPosts.id),
    redditCommentId: bigint('reddit_comment_id', { mode: 'number' }).references(() => redditComments.id),
    tweetId: bigint('tweet_id', { mode: 'number' }).references(() => tweets.id),
    newsArticleId: bigint('news_article_id', { mode: 'number' }).references(() => newsArticles.id),
    chanPostId: bigint('chan_post_id', { mode: 'number' }).references(() => chanPosts.id),
    kind: itemKind('kind').notNull(),
    note: text('note'),
    similarity: real('similarity'), // null when this item started the story
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'story_items_exactly_one_item',
      sql`num_nonnulls(${t.redditPostId}, ${t.redditCommentId}, ${t.tweetId}, ${t.newsArticleId}, ${t.chanPostId}) = 1`,
    ),
    uniqueIndex('story_items_reddit_post_story_key').on(t.redditPostId, t.storyId),
    uniqueIndex('story_items_reddit_comment_story_key').on(t.redditCommentId, t.storyId),
    uniqueIndex('story_items_tweet_story_key').on(t.tweetId, t.storyId),
    uniqueIndex('story_items_news_article_story_key').on(t.newsArticleId, t.storyId),
    uniqueIndex('story_items_chan_post_story_key').on(t.chanPostId, t.storyId),
    index('story_items_story_added_at_idx').on(t.storyId, t.addedAt),
  ],
);
