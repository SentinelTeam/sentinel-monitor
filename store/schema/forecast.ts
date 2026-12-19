import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';
import { weeklyDigests } from './digests';
import { NOVELTY_DIMENSIONS } from './novelty';

// ── forecasting questions written from the weekly report's storylines (analyze/forecast/) ─────────────

// One row per time the job wrote questions for a weekly report. It is made when the job starts, so a weekly is not started twice, and
// filled in when the job ends. A run that died stays 'working'; the command `pnpm analyze:forecast -- --again` makes a new one.
export const forecastRuns = pgTable(
  'forecast_runs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    weeklyDigestId: bigint('weekly_digest_id', { mode: 'number' })
      .notNull()
      .references(() => weeklyDigests.id),
    status: text('status', { enum: ['working', 'done', 'failed'] })
      .notNull()
      .default('working'),
    // True when the weekly was not the newest one when the run was made: its questions were written with a search that could already see what
    // happened after that week, so they are a sample to look at and must never be forecast or scored.
    backfilled: boolean('backfilled').notNull().default(false),
    model: text('model').notNull(),
    storylines: integer('storylines').notNull().default(0), // storylines it wrote questions for
    questions: integer('questions').notNull().default(0), // rows it added to forecast_questions
    kept: integer('kept').notNull().default(0), // of those, the ones the verifier passed and that are no duplicate
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('forecast_runs_weekly_idx').on(t.weeklyDigestId)],
);

// One row per question the job wrote, the ones the verifier dropped too (so a reviewer can check the verifier). A row is complete when it is
// inserted and is never edited: the verdict, whether it is kept and what it duplicates are decided before the insert.
export const forecastQuestions = pgTable(
  'forecast_questions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    runId: bigint('run_id', { mode: 'number' })
      .notNull()
      .references(() => forecastRuns.id),
    // Where it came from: the storyline's id in that run's weekly report ("military.2") and its headline, as they were.
    storylineId: text('storyline_id').notNull(),
    storylineHeadline: text('storyline_headline').notNull(),
    // 'pipeline': drafted, refined and verified with searches. 'baseline': written in one call with no search, kept for comparison.
    origin: text('origin', { enum: ['pipeline', 'baseline'] }).notNull(),
    draft: text('draft'), // the rough question it was refined from (pipeline only)
    title: text('title').notNull(), // the yes/no question
    background: text('background').notNull(), // the state of things on the day it was written
    windowStart: date('window_start', { mode: 'string' }).notNull(),
    deadline: date('deadline', { mode: 'string' }).notNull(),
    resolution: text('resolution').notNull(), // what counts as yes, and how it is settled
    sources: jsonb('sources').notNull(), // [{ name, url }]: what settles it
    used: jsonb('used').notNull(), // [{ key, what }]: the items of ours (n12) and web pages (w3) it was written from
    problems: jsonb('problems').notNull(), // what the code found wrong with it (a deadline outside the window, no source named)
    // The verifier's answer: { meaningful, unambiguous, resolvable, probability, reason }. Null when the verifier failed.
    // `probability` is a rough estimate that helps judge the question; it is not a forecast.
    verdict: jsonb('verdict'),
    // The verifier passed it, the code found no problem and it duplicates nothing: the questions to show and, later, to forecast.
    kept: boolean('kept').notNull(),
    // The earlier question that asks the same thing, when there is one.
    duplicateOf: bigint('duplicate_of', { mode: 'number' }).references((): AnyPgColumn => forecastQuestions.id),
    // sha256 of the title, the window and the resolution rule: proof of what the question said when it was written.
    textHash: text('text_hash').notNull(),
    embedding: vector('embedding', { dimensions: NOVELTY_DIMENSIONS }), // of the title and the resolution rule, to find duplicates
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('forecast_questions_hash_key').on(t.textHash),
    index('forecast_questions_run_idx').on(t.runId),
    index('forecast_questions_deadline_idx')
      .on(t.deadline)
      .where(sql`${t.kept}`),
    check('forecast_questions_window', sql`${t.deadline} > ${t.windowStart}`),
  ],
);

// What a reviewer thinks of a question: one row per question and person, changed when the person rates it again (the question's own
// row never changes). Each mark is from 1 (poor) to 5 (excellent); one left out is not rated yet. The person is kept by the email the API
// knows them by: with the login off in development the one person has no row in auth_user.
export const forecastQuestionRatings = pgTable(
  'forecast_question_ratings',
  {
    questionId: bigint('question_id', { mode: 'number' })
      .notNull()
      .references(() => forecastQuestions.id),
    rater: text('rater').notNull(),
    interesting: smallint('interesting'), // would an analyst of global risks want to know the answer?
    original: smallint('original'), // more than the obvious question about its storyline?
    verifiable: smallint('verifiable'), // on the deadline, could the answer be found in about ten minutes?
    clear: smallint('clear'), // would two people reading the rule agree on yes or no?
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('forecast_question_ratings_key').on(t.questionId, t.rater),
    check(
      'forecast_question_ratings_marks',
      sql`${t.interesting} BETWEEN 1 AND 5 AND ${t.original} BETWEEN 1 AND 5 AND ${t.verifiable} BETWEEN 1 AND 5 AND ${t.clear} BETWEEN 1 AND 5`,
    ),
  ],
);

// A forecast of a question: one row per question, version and model, made on the day the question is written (forecaster/). The same
// forecaster answers in four versions that differ only in what it reads first:
//   1 nothing (the model alone)   2 the monitor's data, up to the day the question was written   3 the web   4 both
// A row is complete when it is inserted and is never edited.
export const questionForecasts = pgTable(
  'question_forecasts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    questionId: bigint('question_id', { mode: 'number' })
      .notNull()
      .references(() => forecastQuestions.id),
    version: smallint('version').notNull(),
    model: text('model').notNull(),
    forecaster: text('forecaster').notNull(), // the program that forecast and its version, e.g. "forecasting-tools 0.3.7"
    // In percent. The forecast is the median of the runs; low and high are the smallest and the largest run.
    probability: numeric('probability', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    low: numeric('low', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    high: numeric('high', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    runs: jsonb('runs').notNull(), // [{ probability, rationale }]: every run, as the model wrote it
    research: text('research').notNull(), // what it was given to read before forecasting ('' in version 1)
    sources: jsonb('sources').notNull(), // [{ key, what }]: the items of ours and the web pages behind that reading
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    // sha256 of the question's hash, the version, the model, the forecast and its runs: proof of what was forecast when.
    contentHash: text('content_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('question_forecasts_key').on(t.questionId, t.version, t.model),
    uniqueIndex('question_forecasts_hash_key').on(t.contentHash),
    check('question_forecasts_version', sql`${t.version} BETWEEN 1 AND 4`),
    check(
      'question_forecasts_range',
      sql`${t.low} >= 0 AND ${t.low} <= ${t.probability} AND ${t.probability} <= ${t.high} AND ${t.high} <= 100`,
    ),
  ],
);

// How a question turned out: one row per question, written after its deadline by the resolver (analyze/forecast/resolve.ts). Three
// readers settle the question on their own; when they do not all give the same outcome a stronger model decides. Experimental: nobody
// has yet measured how often the resolver is right. A row is complete when it is inserted and is never edited.
export const questionResolutions = pgTable(
  'question_resolutions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    questionId: bigint('question_id', { mode: 'number' })
      .notNull()
      .references(() => forecastQuestions.id),
    outcome: text('outcome', { enum: ['yes', 'no', 'cant_tell'] }).notNull(),
    // Every reader gave the same outcome. When false the outcome is the decider's, and a person should check it.
    agreed: boolean('agreed').notNull(),
    // One per reader, in order: { outcome, evidence: [{ url, quote, date }], explanation, weaknesses, searches }, or { error } for a
    // reader that failed.
    readings: jsonb('readings').notNull(),
    decision: jsonb('decision'), // the decider's reading, in the same shape; null when the readers agreed
    readerModel: text('reader_model').notNull(),
    deciderModel: text('decider_model'), // null when the readers agreed
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('question_resolutions_question_key').on(t.questionId),
    check('question_resolutions_outcome', sql`${t.outcome} IN ('yes', 'no', 'cant_tell')`),
    check('question_resolutions_decision', sql`${t.agreed} = (${t.decision} IS NULL)`),
  ],
);
