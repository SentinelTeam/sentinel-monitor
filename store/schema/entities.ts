import { sql } from 'drizzle-orm';
import { type AnyPgColumn, bigint, index, pgEnum, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { runs } from './runs';
import { storyItems } from './stories';

// ── entities ────────────────────────────────────────────────────────────

export const entityKind = pgEnum('entity_kind', ['person', 'org', 'place', 'other']);

// A real-world person, organisation or place.
export const entities = pgTable(
  'entities',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kind: entityKind('kind').notNull(),
    canonicalName: text('canonical_name').notNull(),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'`),
    wikidataId: text('wikidata_id'),
    mergedInto: bigint('merged_into', { mode: 'number' }).references((): AnyPgColumn => entities.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('entities_wikidata_id_key').on(t.wikidataId),
    index('entities_aliases_idx').using('gin', t.aliases),
  ],
);

// What a text literally said ("國防部", "Taiwan's MND"). entity_id is the judgement and can be redone.
export const entityMentions = pgTable(
  'entity_mentions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    storyItemId: bigint('story_item_id', { mode: 'number' })
      .references(() => storyItems.id)
      .notNull(),
    surface: text('surface').notNull(),
    kind: entityKind('kind').notNull(),
    entityId: bigint('entity_id', { mode: 'number' }).references(() => entities.id), // null = not resolved yet
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
  },
  (t) => [
    index('entity_mentions_story_item_idx').on(t.storyItemId),
    index('entity_mentions_entity_idx').on(t.entityId),
  ],
);
