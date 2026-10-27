import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';
import { analyzableItems } from './analysis';
import { authUser } from './auth';

// ── novelty: items that nothing earlier resembles (docs/designs/new-kind.md) ─────────────────────────
// All new tables and none of them on analyzable_items, the hot table of the analysis: nothing here locks it.

// The vector of a kept item, one row per item and model. Kept apart from analyzable_items so that a second model can sit beside the first,
// and because vectors are written by a worker some time after the item is kept. `embedding` is the first NOVELTY_DIMENSIONS numbers of the
// model's answer, made unit length again (text-embedding-3 is trained so that a prefix still works); another size needs another column.
// `english` and `published_at` are kept here so that the search for the closest earlier item needs no join to the five source tables.
export const NOVELTY_DIMENSIONS = 512;
export const itemEmbeddings = pgTable(
  'item_embeddings',
  {
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => analyzableItems.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    embedding: vector('embedding', { dimensions: NOVELTY_DIMENSIONS }).notNull(),
    english: boolean('english').notNull(),
    // The raw text of a post from a subreddit nobody watches, not the summary of a kept item: the search for the closest earlier item never
    // returns these rows (docs/designs/unwatched-subreddits.md), only the kept items.
    unwatched: boolean('unwatched').notNull().default(false),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.model] }),
    // What the search reads: the English rows of a model, by date. No vector index yet: about 0.1 s an item at 24,000 rows (measured), so one is needed at about 100,000 (docs/designs/new-kind.md).
    index('item_embeddings_search_idx')
      .on(t.model, t.publishedAt)
      .where(sql`english`),
  ],
);

// How novel an item was when it was kept: the closest earlier kept English item and the similarity to it (cosine, 1 is the same text). Stored raw:
// what counts as flagged is decided when it is read, so there is no threshold to go stale. Null nearest: nothing earlier to compare with.
export const itemNovelty = pgTable(
  'item_novelty',
  {
    itemId: bigint('item_id', { mode: 'number' })
      .primaryKey()
      .references(() => analyzableItems.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    nearestItemId: bigint('nearest_item_id', { mode: 'number' }).references(() => analyzableItems.id, {
      onDelete: 'set null',
    }),
    similarity: real('similarity'),
    scoredAt: timestamp('scored_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('item_novelty_similarity_range', sql`${t.similarity} BETWEEN -1 AND 1`),
    index('item_novelty_similarity_idx').on(t.similarity),
  ],
);

// An analyst's answer to "was this flag useful?": one per person and item. NOT USED: the answers are switched off (docs/designs/new-kind.md), and
// this is the shape migration 0015 gave the table, which is applied. When the answers come back the person should be kept by the email the
// API knows them by (it has no id, and with the login off in development the one person has no row in auth_user): a migration 0016.
export const itemNoveltyFeedback = pgTable(
  'item_novelty_feedback',
  {
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => analyzableItems.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
    useful: boolean('useful').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('item_novelty_feedback_key').on(t.itemId, t.userId)],
);
