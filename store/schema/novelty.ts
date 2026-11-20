import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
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
// Postgres's text-search type: the words of a text, ready to be matched (drizzle has no type of its own for it).
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
export const EMBEDDING_POOLS = ['kept', 'unwatched', 'chan'] as const;
export type EmbeddingPool = (typeof EMBEDDING_POOLS)[number];
export const itemEmbeddings = pgTable(
  'item_embeddings',
  {
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => analyzableItems.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    embedding: vector('embedding', { dimensions: NOVELTY_DIMENSIONS }).notNull(),
    english: boolean('english').notNull(),
    // Whose vector this is: 'kept' (a kept item's summary: the only rows the search of a kept item looks at), 'unwatched' (the raw text of a post
    // of a subreddit nobody watches) or 'chan' (the raw text of a 4chan thread's first post). A raw vector is not comparable with a summary's, so it
    // never counts as the closest earlier item of a kept one (docs/designs/unwatched-subreddits.md, docs/designs/chan-new.md).
    pool: text('pool', { enum: EMBEDDING_POOLS }).notNull().default('kept'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The words of a kept item's title and summary, for the search by words (analyze/lib/find-items.ts). Filled by a trigger when the row is
    // saved, so no code has to remember to; null for the other pools. Without it that search built the words of every item of the last days
    // on each call, 7 to 60 seconds (docs/designs/deep-research.md).
    search: tsvector('search'),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.model] }),
    index('item_embeddings_words_idx').using('gin', t.search),
    // What the novelty scorer reads: the English rows of a model, by date. No vector index yet: scoring an item takes about 0.1 s at 24,000 rows (measured),
    // so one is needed at about 100,000 (docs/designs/new-kind.md).
    index('item_embeddings_search_idx')
      .on(t.model, t.publishedAt)
      .where(sql`english`),
    // What the meaning search of research and the lookup reads (byMeaning in analyze/lib/find-items.ts): the kept rows of a model, by date. The index above
    // covers only the English rows, which that query does not ask for, so it could not use it.
    index('item_embeddings_kept_idx')
      .on(t.model, t.publishedAt)
      .where(sql`pool = 'kept'`),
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
