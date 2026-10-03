import { bigint, date, index, jsonb, pgTable, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { runs } from './runs';

// ── digests ─────────────────────────────────────────────────────────────

// A frozen copy of each day's desk views: exactly what analysts saw that day.
export const digests = pgTable(
  'digests',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    date: date('date', { mode: 'string' }).notNull(),
    runId: bigint('run_id', { mode: 'number' }).references(() => runs.id).notNull(),
    content: jsonb('content').notNull(), // validated against a zod schema before insert
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('digests_run_key').on(t.runId), index('digests_date_idx').on(t.date)],
);
