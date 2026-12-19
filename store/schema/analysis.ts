import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { digests } from './digests';
import { chanPosts, forumComments, newsArticles, redditComments, redditPosts, tweets } from './sources';

// ── analysis: one row per item, and where that item is ──────────────────

// The states an item moves through (docs/designs/analysis-pipeline.md).
export const ITEM_STATES = [
  'skipped',
  'pending_1',
  'rejected_1',
  'pending_2',
  'rejected_2',
  'ready',
  'reported',
  'failed',
] as const;
export type ItemState = (typeof ITEM_STATES)[number];

// Every item analysis knows about, with its state, the output of each stage and the lease of the worker that
// has it. Holds identity and state, NOT the item's text: that stays in the source table and is read by a join
// when a batch is claimed. Replaces the old analyzable_items view, which nothing read.
export const analyzableItems = pgTable(
  'analyzable_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kind: text('kind').notNull(), // news_article | reddit_post | reddit_comment | tweet | chan_post | forum_comment
    // The item: an exclusive arc, as in item_labels and story_items.
    newsArticleId: bigint('news_article_id', { mode: 'number' }).references(() => newsArticles.id),
    redditPostId: bigint('reddit_post_id', { mode: 'number' }).references(() => redditPosts.id),
    redditCommentId: bigint('reddit_comment_id', { mode: 'number' }).references(() => redditComments.id),
    tweetId: bigint('tweet_id', { mode: 'number' }).references(() => tweets.id),
    // A 4chan post, the first of its thread or a reply: both are items, a reply is judged with its thread as context.
    chanPostId: bigint('chan_post_id', { mode: 'number' }).references(() => chanPosts.id),
    // A LessWrong or EA Forum comment (collect/forums); its post is a news_article. Judged with the post's title and start as context.
    forumCommentId: bigint('forum_comment_id', { mode: 'number' }).references(() => forumComments.id),

    state: text('state').notNull().default('pending_1'),
    skipReason: text('skip_reason'),

    // Stage 1: cheap triage.
    relevant: boolean('relevant'),
    score1: smallint('score_1'), // 1–10
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{}'`),
    reason1: text('reason_1'),
    model1: text('model_1'),
    prompt1: text('prompt_1'),

    // Stage 2: the full text, a stronger model.
    summary: text('summary'),
    importance: smallint('importance'), // 1–10
    // Stage 2 says the item itself is old: a repost or a page crawled long after it was written, not new reporting that
    // mentions an old event. Such an item ends as rejected_2 whatever its importance. Null: the prompt did not ask (before review.v2).
    oldNews: boolean('old_news'),
    reason2: text('reason_2'),
    model2: text('model_2'),
    prompt2: text('prompt_2'),
    textChars: integer('text_chars'), // how much of the item the model saw

    reportId: bigint('report_id', { mode: 'number' }).references(() => digests.id),

    // Places (docs/designs/map-places.md): when the places named in the item's title and summary were extracted, and with which prompt.
    // Null: not yet. An item with no places is marked too, or it would be read again for ever. A bad answer counts an attempt.
    placesAt: timestamp('places_at', { withTimezone: true }),
    placesPrompt: text('places_prompt'),
    placesAttempts: smallint('places_attempts').notNull().default(0),

    // Novelty (analyze/steps/novelty.ts): when a vector of the item was saved in item_embeddings. Null: none yet. It is here so that
    // "the kept items without a vector" is a small index (below) and not a join over every kept item; item_embeddings stays the truth.
    embeddedAt: timestamp('embedded_at', { withTimezone: true }),

    // Work bookkeeping. A worker owns the item while lease_expires_at is in the future.
    attempts: smallint('attempts').notNull().default(0), // bad answers; the provider failing does not count
    lastError: text('last_error'),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    enqueuedAt: timestamp('enqueued_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'analyzable_items_exactly_one_item',
      sql`num_nonnulls(${t.newsArticleId}, ${t.redditPostId}, ${t.redditCommentId}, ${t.tweetId}, ${t.chanPostId}, ${t.forumCommentId}) = 1`,
    ),
    check(
      'analyzable_items_state',
      sql`${t.state} IN ('skipped','pending_1','rejected_1','pending_2','rejected_2','ready','reported','failed')`,
    ),
    check('analyzable_items_score_1_range', sql`${t.score1} BETWEEN 1 AND 10`),
    check('analyzable_items_importance_range', sql`${t.importance} BETWEEN 1 AND 10`),
    uniqueIndex('analyzable_items_news_article_key').on(t.newsArticleId),
    uniqueIndex('analyzable_items_reddit_post_key').on(t.redditPostId),
    uniqueIndex('analyzable_items_reddit_comment_key').on(t.redditCommentId),
    uniqueIndex('analyzable_items_tweet_key').on(t.tweetId),
    uniqueIndex('analyzable_items_chan_post_key').on(t.chanPostId),
    uniqueIndex('analyzable_items_forum_comment_key').on(t.forumCommentId),
    // What a worker looks for: items in a state, of one kind, newest first.
    index('analyzable_items_claim_idx').on(t.state, t.kind, t.enqueuedAt),
    index('analyzable_items_report_idx').on(t.reportId),
    // What the places worker looks for: kept items whose places are not extracted yet (a small slice of the table).
    index('analyzable_items_places_idx')
      .on(t.id)
      .where(sql`state IN ('ready','reported') AND places_at IS NULL AND places_attempts < 3`),
    // Items in a state, of one kind, by id: the comment filter's "newest waiting comments", and the count by state from the index alone.
    index('analyzable_items_state_kind_id_idx').on(t.state, t.kind, t.id),
    // What the novelty worker looks for: kept items without a vector yet (a small slice of the table).
    index('analyzable_items_embed_idx')
      .on(t.id)
      .where(sql`state IN ('ready','reported') AND summary IS NOT NULL AND embedded_at IS NULL`),
  ],
);

// The places an item is about, below country level (docs/designs/map-places.md). `name_key` is the name made comparable (lowercase, no accents
// or punctuation, no leading "the"), so "the Strait of Hormuz" and "Strait of Hormuz" group; `country` is the ISO alpha-3 of the country the
// place is in, or empty; `role` is whether what the item says happens there ("event") or it is only a dateline or a passing mention.
export const PLACE_KINDS = ['city', 'region', 'water', 'facility', 'other'] as const;
export const PLACE_ROLES = ['event', 'mention'] as const;
export const itemPlaces = pgTable(
  'item_places',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => analyzableItems.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    kind: text('kind').notNull(),
    country: text('country').notNull().default(''),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('item_places_kind', sql`${t.kind} IN ('city','region','water','facility','other')`),
    check('item_places_role', sql`${t.role} IN ('event','mention')`),
    uniqueIndex('item_places_item_key').on(t.itemId, t.nameKey, t.kind), // a second write of the same item changes nothing
    index('item_places_key_idx').on(t.nameKey, t.kind),
  ],
);

// A named lease, for work there must be only one of at a time (the daily report).
export const analysisLeases = pgTable('analysis_leases', {
  name: text('name').primaryKey(),
  owner: text('owner').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

// One row per LLM call: the daily cost cap is the sum of today's rows.
export const llmSpend = pgTable(
  'llm_spend',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    stage: text('stage').notNull(), // stage1 | stage2 | report | ask | places | original | novelty | signals | research | connector | forecast | resolve
    model: text('model').notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
  },
  (t) => [index('llm_spend_at_idx').on(t.at)],
);

// Where a link in a tweet leads (analyze/lib/links.ts): tweets carry short links (t.co, reut.rs, wapo.st) and the report links to the
// article. A cache, so a link seen twice is followed once. A null final_url: it could not be followed; it is tried again after a day.
export const resolvedLinks = pgTable('resolved_links', {
  url: text('url').primaryKey(),
  finalUrl: text('final_url'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }).notNull().defaultNow(),
});

// The original article of an item that names one but links to none (analyze/steps/originals.ts): a search found it, and a model picked
// it from the results. One row per item and decision, so a report made again does not search again. status 'found' has the url;
// 'none': the search had no result that qualified. A search that failed (the network, the key) leaves no row and is tried again.
export const itemOriginals = pgTable('item_originals', {
  itemId: bigint('item_id', { mode: 'number' })
    .primaryKey()
    .references(() => analyzableItems.id, { onDelete: 'cascade' }),
  status: text('status').notNull(), // found | none
  url: text('url'),
  title: text('title'),
  query: text('query').notNull(),
  model: text('model').notNull(),
  searchedAt: timestamp('searched_at', { withTimezone: true }).notNull().defaultNow(),
});

// Settings of the analysis that a person changes on Settings → Analysis, one row per setting that was changed (none: what .env and
// analyze/config.ts say). For now only the models: key is the name in config.ts's MODELS (triage, review, ...), value an OpenRouter model id,
// and hosts the hosts that model is pinned to (null: no pin of its own, so analyze/lib/routing.ts decides; empty: no pin at all).
// The analysis processes read this table every minute (analyze/lib/overrides.ts).
export const analysisSettings = pgTable('analysis_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  hosts: text('hosts').array(),
  changedBy: text('changed_by').notNull(),
  changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
});

// Shadow mode of the filter in front of stage 1 (docs/designs/comment-prefilter.md): the score a model gave an item, kept next to what stage 1 decided,
// to measure how many items it would drop and how many passes it would lose BEFORE it drops anything. Nothing in the pipeline reads it. One row per
// item and model, so a new model scores the same items again without losing the old scores. score is P(stage 1 passes it), already divided by the
// model's temperature; the cut-off is not stored (it is chosen when the report is made).
export const filterScores = pgTable(
  'filter_scores',
  {
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => analyzableItems.id, { onDelete: 'cascade' }),
    model: text('model').notNull(), // e.g. sentinel_v2
    score: doublePrecision('score').notNull(),
    scoredAt: timestamp('scored_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.model] }),
    index('filter_scores_model_scored_at_idx').on(t.model, t.scoredAt),
  ],
);

// Early signals (docs/designs/early-signals.md): for a country and a day, what a model found in a sample of that country's Reddit comments that the daily
// report does not have yet. One row of country_lead_runs for every window that was looked at (a window with too few comments is marked too, with no model:
// `model` is empty, so it is not looked at again); one row of country_leads for every lead it wrote. A day made again with the same prompt replaces its
// leads. The leads are what commenters say: the comment ids and the report's item ids behind each are kept, so a page can link to them.
export const countryLeadRuns = pgTable(
  'country_lead_runs',
  {
    country: text('country').notNull(), // ISO alpha-3, the scope country:XXX of the country's subreddits
    day: date('day', { mode: 'string' }).notNull(), // the UTC day of the comments
    prompt: text('prompt').notNull(),
    model: text('model').notNull(), // '' when the window had too few comments to look at
    comments: integer('comments').notNull(), // the comments of the window that were long enough to count
    shown: integer('shown').notNull(), // how many of them the model saw
    leads: integer('leads').notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.country, t.day, t.prompt] })],
);

export const countryLeads = pgTable(
  'country_leads',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    country: text('country').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    prompt: text('prompt').notNull(),
    position: smallint('position').notNull(), // the order the model wrote them in
    headline: text('headline').notNull(),
    summary: text('summary').notNull(),
    whyItMatters: text('why_it_matters').notNull(),
    importance: smallint('importance').notNull(), // 1-10
    confidence: text('confidence').notNull(), // low | medium | high
    coverage: text('coverage').notNull(), // related | new (a lead the report covers is not written)
    relatedItemIds: bigint('related_item_ids', { mode: 'number' })
      .array()
      .notNull()
      .default(sql`'{}'`), // analyzable_items.id of the kept items it adds to
    commentIds: bigint('comment_ids', { mode: 'number' })
      .array()
      .notNull()
      .default(sql`'{}'`), // reddit_comments.id of the comments behind it
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('country_leads_importance_range', sql`${t.importance} BETWEEN 1 AND 10`),
    check('country_leads_confidence', sql`${t.confidence} IN ('low','medium','high')`),
    check('country_leads_coverage', sql`${t.coverage} IN ('related','new')`),
    index('country_leads_day_idx').on(t.day, t.country),
  ],
);
