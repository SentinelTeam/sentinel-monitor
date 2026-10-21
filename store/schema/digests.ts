import { bigint, date, index, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { runs } from './runs';

// ── digests ─────────────────────────────────────────────────────────────

// A frozen copy of each day's desk views: exactly what analysts saw that day.
export const digests = pgTable(
  'digests',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    date: date('date', { mode: 'string' }).notNull(),
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
    content: jsonb('content').notNull(), // validated against a zod schema before insert
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('digests_run_key').on(t.runId), index('digests_date_idx').on(t.date)],
);

// The weekly report: built from the seven daily digests that end on `week_end` (the date of the last one), not from items.
// One row per run; the reading API shows the newest for a week_end. Kept apart from `digests` so the daily list stays daily.
export const weeklyDigests = pgTable(
  'weekly_digests',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    weekEnd: date('week_end', { mode: 'string' }).notNull(),
    topic: text('topic'), // null = the general weekly; otherwise the topic it is about ("ai"): see WEEKLY_TOPICS in analyze/config.ts
    runId: bigint('run_id', { mode: 'number' })
      .references(() => runs.id)
      .notNull(),
    content: jsonb('content').notNull(), // validated against analyze/steps/weekly-schema.ts before insert
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('weekly_digests_run_key').on(t.runId),
    index('weekly_digests_week_end_idx').on(t.topic, t.weekEnd),
  ],
);
