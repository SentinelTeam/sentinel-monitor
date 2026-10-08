import { bigint, text, timestamp, vector } from 'drizzle-orm/pg-core';

// ── shared building blocks ──────────────────────────────────────────────

export const EMBEDDING_DIMENSIONS = 1536; // text-embedding-3-small

// Core columns shared by every source table. Analysis reads exactly these (analyze/items.ts),
// so every collector must fill them (see "Adding a collector" in collect/README.md).
export const coreColumns = () => ({
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  externalId: text('external_id').notNull(),
  url: text('url'),
  author: text('author'),
  body: text('body'),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  collectedAt: timestamp('collected_at', { withTimezone: true }).notNull().defaultNow(),
  embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
});

