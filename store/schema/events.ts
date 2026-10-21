import { bigint, index, pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { runs } from './runs';
import { stories, storyItems } from './stories';
import { entities } from './entities';

// ── events ──────────────────────────────────────────────────────────────

export const datePrecision = pgEnum('date_precision', ['hour', 'day', 'month', 'approx']);
export const eventRole = pgEnum('event_role', ['actor', 'target', 'place', 'other']);

// Something that happened: who did what to whom, where, when.
export const events = pgTable(
  'events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    storyId: bigint('story_id', { mode: 'number' })
      .references(() => stories.id)
      .notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }), // when it happened, not when it was reported
    datePrecision: datePrecision('date_precision').notNull(),
    action: text('action').notNull(), // short verb phrase: "enter waters near"
    description: text('description'),
    placeEntityId: bigint('place_entity_id', { mode: 'number' }).references(() => entities.id),
    createdRunId: bigint('created_run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
  },
  (t) => [index('events_story_idx').on(t.storyId)],
);

export const eventEntities = pgTable(
  'event_entities',
  {
    eventId: bigint('event_id', { mode: 'number' })
      .references(() => events.id)
      .notNull(),
    entityId: bigint('entity_id', { mode: 'number' })
      .references(() => entities.id)
      .notNull(),
    role: eventRole('role').notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.entityId, t.role] }), index('event_entities_entity_idx').on(t.entityId)],
);

// "This item reports that this happened." No stance: disagreement lives in claims.
export const eventEvidence = pgTable(
  'event_evidence',
  {
    eventId: bigint('event_id', { mode: 'number' })
      .references(() => events.id)
      .notNull(),
    storyItemId: bigint('story_item_id', { mode: 'number' })
      .references(() => storyItems.id)
      .notNull(),
    quote: text('quote').notNull(), // verbatim from the item's text, checked before insert
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.storyItemId] })],
);
