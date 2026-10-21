import { sql } from 'drizzle-orm';
import { bigint, jsonb, numeric, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// ── runs ────────────────────────────────────────────────────────────────

export const runStatus = pgEnum('run_status', ['running', 'done', 'failed']);

export const runs = pgTable('runs', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  pipeline: text('pipeline').notNull(),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
  models: text('models')
    .array()
    .notNull()
    .default(sql`'{}'`),
  promptVersions: text('prompt_versions')
    .array()
    .notNull()
    .default(sql`'{}'`),
  status: runStatus('status').notNull().default('running'),
  costUsd: numeric('cost_usd', { precision: 10, scale: 4 }).notNull().default('0'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  // Items and calls per stage, e.g. { read: 812, skipped: 90, triaged: 722, relevant: 64, ... }.
  // Run metadata for the log and cost tracking, not data anything joins on.
  counts: jsonb('counts').$type<Record<string, number>>().notNull().default({}),
  error: text('error'),
});
