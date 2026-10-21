import { bigint, index, pgEnum, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { runs } from './runs';
import { stories, storyItems } from './stories';
import { entities } from './entities';
import { events } from './events';

// ── claims ──────────────────────────────────────────────────────────────

export const claimType = pgEnum('claim_type', ['factual', 'numeric', 'attribution', 'intent', 'forecast']);
export const claimRole = pgEnum('claim_role', ['subject', 'object']);
export const stance = pgEnum('stance', ['supports', 'refutes', 'restates']);

// Something someone asserts, which may be true or false.
export const claims = pgTable(
  'claims',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    storyId: bigint('story_id', { mode: 'number' })
      .references(() => stories.id)
      .notNull(),
    eventId: bigint('event_id', { mode: 'number' }).references(() => events.id), // the event it's about, if any
    text: text('text').notNull(),
    type: claimType('type').notNull(),
    createdRunId: bigint('created_run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
  },
  (t) => [index('claims_story_idx').on(t.storyId), index('claims_event_idx').on(t.eventId)],
);

export const claimEntities = pgTable(
  'claim_entities',
  {
    claimId: bigint('claim_id', { mode: 'number' })
      .references(() => claims.id)
      .notNull(),
    entityId: bigint('entity_id', { mode: 'number' })
      .references(() => entities.id)
      .notNull(),
    role: claimRole('role').notNull(),
  },
  (t) => [primaryKey({ columns: [t.claimId, t.entityId, t.role] }), index('claim_entities_entity_idx').on(t.entityId)],
);

// An item's position on a claim, and who is actually making it.
export const claimEvidence = pgTable(
  'claim_evidence',
  {
    claimId: bigint('claim_id', { mode: 'number' })
      .references(() => claims.id)
      .notNull(),
    storyItemId: bigint('story_item_id', { mode: 'number' })
      .references(() => storyItems.id)
      .notNull(),
    stance: stance('stance').notNull(),
    quote: text('quote').notNull(), // verbatim from the item's text, checked before insert
    // The claimant, not the outlet: Reuters reporting what the MND said → the MND. null = anonymous.
    assertedByEntityId: bigint('asserted_by_entity_id', { mode: 'number' }).references(() => entities.id),
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.claimId, t.storyItemId] }),
    index('claim_evidence_asserted_by_idx').on(t.assertedByEntityId),
  ],
);
