import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { tweets } from './sources';

// ── asks: a question put to the tweets of a list (docs/designs/twitter-ask.html) ──────────────────────

export const ASK_STATES = ['queued', 'filtering', 'summarizing', 'done', 'failed', 'cancelled'] as const;
export type AskState = (typeof ASK_STATES)[number];

// One ask: the two questions, which tweets they are about, how far the worker got, and the answer. The tweets are chosen when
// the ask is made (ask_items), so the total does not move while it runs.
export const askJobs = pgTable(
  'ask_jobs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    filterQuestion: text('filter_question').notNull(), // a tweet passes when the answer is yes
    summaryQuestion: text('summary_question').notNull(), // what the summary of the passed tweets should answer
    list: text('list'), // the scope: a list name ...
    usernames: text('usernames')
      .array()
      .notNull()
      .default(sql`'{}'`), // ... or these accounts
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('queued'),
    total: integer('total').notNull().default(0), // distinct tweets (a retweet counts as its original)
    processed: integer('processed').notNull().default(0), // judged so far
    passed: integer('passed').notNull().default(0),
    estimateUsd: numeric('estimate_usd', { precision: 8, scale: 4 }).notNull().default('0'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    result: jsonb('result'), // { summary, used, passed, sources: [...] } when done
    error: text('error'),
    attempts: smallint('attempts').notNull().default(0), // bad answers in a row; the provider failing does not count
    // A worker owns the ask while lease_expires_at is in the future; a dead worker's lease runs out and another takes over.
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    check('ask_jobs_state', sql`${t.status} IN ('queued','filtering','summarizing','done','failed','cancelled')`),
    check('ask_jobs_scope', sql`(${t.list} IS NOT NULL) <> (cardinality(${t.usernames}) > 0)`),
    index('ask_jobs_status_idx').on(t.status, t.id),
    index('ask_jobs_created_idx').on(t.createdAt),
  ],
);

// One row per tweet of the ask, from the moment it is made: `pass` is empty until the tweet is judged. The rows are the progress.
export const askItems = pgTable(
  'ask_items',
  {
    askId: bigint('ask_id', { mode: 'number' })
      .notNull()
      .references(() => askJobs.id, { onDelete: 'cascade' }),
    tweetId: bigint('tweet_id', { mode: 'number' })
      .notNull()
      .references(() => tweets.id),
    pass: boolean('pass'),
    reason: text('reason'),
  },
  (t) => [
    primaryKey({ columns: [t.askId, t.tweetId] }),
    // What the worker looks for: the tweets of an ask that are not judged yet.
    index('ask_items_unjudged_idx')
      .on(t.askId, t.tweetId)
      .where(sql`pass IS NULL`),
  ],
);

// ── lookups: "this happened, what do we have about it?" (docs/designs/event-lookup.md) ──────────────────

export const LOOKUP_STATES = ['queued', 'working', 'done', 'failed', 'cancelled'] as const;
export type LookupState = (typeof LOOKUP_STATES)[number];

// One lookup: a description of an event, the items of the last `days` days that are closest to it (found by meaning and by words, from the
// kept items' vectors) and one answer written from them. All of it is short work, so there are no per-item rows: what was found and the
// answer are kept together in `result`.
export const lookups = pgTable(
  'lookups',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    description: text('description').notNull(), // what the analyst typed about the event
    days: smallint('days').notNull(), // how far back the items may be
    status: text('status').notNull().default('queued'),
    found: integer('found').notNull().default(0), // items the search handed to the model
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    result: jsonb('result'), // { summary, items: [...] } when done
    error: text('error'),
    attempts: smallint('attempts').notNull().default(0), // bad answers in a row; the provider failing does not count
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    check('lookups_state', sql`${t.status} IN ('queued','working','done','failed','cancelled')`),
    index('lookups_status_idx').on(t.status, t.id),
    index('lookups_created_idx').on(t.createdAt),
  ],
);

// ── research_runs: a question answered by several searches of our items and the web (docs/designs/deep-research.md) ──────────────

export const RESEARCH_STATES = ['queued', 'working', 'done', 'failed', 'cancelled'] as const;
export type ResearchState = (typeof RESEARCH_STATES)[number];

// One research run: the question, the most it may spend, and what came of it. A run takes minutes, so unlike a lookup it shows its
// progress: `steps` is the trace (what the model planned, each search and what it found, what each step cost), appended to as the
// run goes, and the page draws it as it is read back. The report is kept with the items and web pages it cites.
export const researchRuns = pgTable(
  'research_runs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    question: text('question').notNull(),
    days: smallint('days').notNull(), // how far back the items may be
    // The most this run may spend; at it the run stops and reports what it has. Null: no limit (what new runs have since 2026-11-16: only the rounds
    // and the searches per round limit a run). The runs made before keep the cap they were given.
    capUsd: numeric('cap_usd', { precision: 6, scale: 2 }),
    status: text('status').notNull().default('queued'),
    partial: boolean('partial').notNull().default(false), // the report was written after the cap was reached, or with a gap the model named
    steps: jsonb('steps')
      .notNull()
      .default(sql`'[]'::jsonb`), // the trace: one entry per event, in order
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    report: jsonb('report'), // { text, items: [...], web: [...] } when done
    error: text('error'),
    attempts: smallint('attempts').notNull().default(0), // bad answers in a row; the provider failing does not count
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    // A session (docs/designs/research-session.md): a person steering the run between rounds.
    mode: text('mode').notNull().default('auto'), // 'auto' goes from round to round to the report; 'supervised' waits after every round
    round: smallint('round').notNull().default(0), // rounds done (a round is one turn of the main model and the searches it started)
    // The checkpoint, saved after every round: the main model's conversation, the evidence shown so far, the leads. It lets a session wait, and a
    // run whose worker died carry on from its last round instead of starting again. Null until the first round is done.
    state: jsonb('state'),
    waitingSince: timestamp('waiting_since', { withTimezone: true }), // set while status is 'waiting'; a session left for a week is closed
    createdBy: text('created_by'), // the email of the person who asked (null for runs made before this existed); only they, or an administrator, steer it
    createdByName: text('created_by_name'),
  },
  (t) => [
    check('research_runs_state', sql`${t.status} IN ('queued','working','waiting','done','failed','cancelled')`),
    check('research_runs_mode', sql`${t.mode} IN ('auto','supervised')`),
    index('research_runs_status_idx').on(t.status, t.id),
    index('research_runs_created_idx').on(t.createdAt),
  ],
);

// What a person did to a session, in order: it is the queue the worker reads at the start of a round and the audit trail (who, what, when), and
// the data for judging the leads the agent raises (which ones people follow and drop). A choice is changed by a newer command that replaces it, so
// nothing is deleted. `appliedAt` is set when the round that used the command has been checkpointed; a command that fails keeps `error`.
export const researchCommands = pgTable(
  'research_commands',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    runId: bigint('run_id', { mode: 'number' })
      .notNull()
      .references(() => researchRuns.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // lead_choice | continue | write_report (more in the next slices)
    args: jsonb('args')
      .notNull()
      .default(sql`'{}'::jsonb`), // lead_choice: { lead: 'L1', choice: 'follow' | 'agent' | 'drop' }
    actor: text('actor').notNull(), // the person's email, or 'system' (a session closed after a week)
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    error: text('error'),
  },
  (t) => [index('research_commands_run_idx').on(t.runId, t.id)],
);


// A check the person asked for on one lead of a waiting session ("Check it now"): one small search, run by the worker on its own, whose findings
// are held until the person uses or discards them. `evidence` is what the check retrieved that the session did not have yet; using the check
// puts it into the session's state and tells the next round what was found. One undecided check per session at a time (the keys of the web
// pages and discussions count from what the session holds).
export const researchChecks = pgTable(
  'research_checks',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    runId: bigint('run_id', { mode: 'number' })
      .notNull()
      .references(() => researchRuns.id, { onDelete: 'cascade' }),
    leadId: text('lead_id'), // L1, L2, ...; null for an agent the person sent to find something out (then `question` says what)
    question: text('question'), // what the person asked an agent to find out, in their own words (null for a check of a lead)
    baseRound: integer('base_round').notNull(), // the round the session was at: a check does not outlive the round it was asked in
    status: text('status').notNull().default('queued'), // queued | working | done | failed
    findings: text('findings'),
    evidence: jsonb('evidence'), // { items, web, talk }: new to the session
    steps: jsonb('steps')
      .notNull()
      .default(sql`'[]'::jsonb`), // the trace of the search, as a run's
    costUsd: numeric('cost_usd', { precision: 8, scale: 6 }).notNull().default('0'),
    error: text('error'),
    decision: text('decision'), // null (undecided) | use | discard
    usedAs: text('used_as'), // when used: agent (its findings go to the main model as a note) | leads (its open points become leads) | both
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  },
  (t) => [
    index('research_checks_run_idx').on(t.runId, t.id),
    check('research_checks_target', sql`${t.leadId} IS NOT NULL OR ${t.question} IS NOT NULL`),
    check('research_checks_used_as', sql`${t.usedAs} IS NULL OR ${t.usedAs} IN ('agent','leads','both')`),
  ],
);

// A question a person asked about a run, answered from what the run already holds (docs/designs/deep-research-log.md, entry 24): the report, the evidence the
// model was shown, the earlier questions. No new search. The worker answers it with one model turn, so it is a queued job like a check, and its cost goes to
// the ledger. `removed` is the citations of the answer that were taken out because the run never retrieved them.
export const researchQuestions = pgTable(
  'research_questions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    runId: bigint('run_id', { mode: 'number' })
      .notNull()
      .references(() => researchRuns.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    status: text('status').notNull().default('queued'), // queued | working | done | failed
    answer: text('answer'),
    removed: integer('removed').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 8, scale: 6 }).notNull().default('0'),
    error: text('error'),
    createdBy: text('created_by').notNull(),
    createdByName: text('created_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  },
  (t) => [
    check('research_questions_state', sql`${t.status} IN ('queued','working','done','failed')`),
    index('research_questions_run_idx').on(t.runId, t.id),
  ],
);
