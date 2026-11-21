// The API's responses: the one shape the server and the reading pages agree on.
// The server checks every response against these before sending it (api/app.ts),
// so a mock and the real data source can't drift apart without failing loudly.
import { z } from 'zod';
import { ReportContent } from '../analyze/steps/report-schema';
import { ROLES } from './auth/roles';
import { WeeklyContent } from '../analyze/steps/weekly-schema';

const Time = z.iso.datetime(); // ISO 8601 in UTC, e.g. 2026-10-04T20:39:05.000Z
const Day = z.iso.date(); // YYYY-MM-DD
const Count = z.number().int().nonnegative();

export const Period = z.enum(['daily', 'weekly']);

// A country or topic label on stories and items: { id: 'country:IRN', label: 'Iran' }.
// The id is a scope as stored in the database (story_scopes.scope, item_labels.scopes).
export const Tag = z.strictObject({ id: z.string(), label: z.string() });
// A tag on a story, with how relevant the story is to it (1–10).
export const TagScore = z.strictObject({ ...Tag.shape, relevance: z.number().int().min(1).max(10) });

export const ItemKind = z.enum([
  'news_article',
  'reddit_post',
  'reddit_comment',
  'tweet',
  'chan_post',
  'forum_comment',
]);
// news = a news feed; social = a subreddit or an X account.
export const SourceType = z.enum(['news', 'social']);

// One source supplies at least half of a story's items ("15 of 21 items from r/worldnews").
export const Concentration = z.strictObject({ source: z.string(), items: Count, totalItems: Count });

// ── reports: GET /reports/:period ───────────────────────────────────────

// A story backed by 2+ independent sources, as listed in a report.
export const ReportStory = z.strictObject({
  rank: z.number().int().positive(), // across the whole report, not per section
  id: z.number().int(),
  title: z.string(),
  summary: z.string().nullable(),
  tags: z.array(TagScore), // highest relevance first
  firstSeen: Time,
  lastSeen: Time,
  newsSources: Count, // independent sources, by type
  socialSources: Count,
  evidence: Count, // evidence items up to the end of the period
  newEvidence: Count, // evidence items in the last day of the period
  evidencePerDay: z.array(Count), // one count per entry of Report.days
  concentration: Concentration.nullable(),
});

// A story with evidence in the period but only one source so far.
export const WeakStory = z.strictObject({
  id: z.number().int(),
  title: z.string(),
  source: z.string(),
  sourceType: SourceType,
  lastSeen: Time,
});

export const Section = z.strictObject({
  key: z.string(), // the tag id, or '_no-other-tag' / '_low-relevance'
  label: z.string(),
  // tag: stories whose top tag (or, with a tag filter, next tag) is this one
  // no-other-tag: with a tag filter, stories that carry only the filtered tag
  // low-relevance: with a tag filter, stories where that tag scores below 7 (often a wrong tag)
  kind: z.enum(['tag', 'no-other-tag', 'low-relevance']),
  total: Count, // stories listed in this section
  oneDayOnly: Count, // weekly: stories left out because they were active on one day only (0 for daily)
  stories: z.array(ReportStory),
  weak: z.strictObject({ total: Count, stories: z.array(WeakStory) }).nullable(), // null unless asked for (?weak=1)
});

// A relevant item that never joined a story.
export const OutsideItem = z.strictObject({
  id: z.string(), // '<kind>:<id>'
  kind: ItemKind,
  source: z.string(),
  sourceType: SourceType,
  text: z.string(),
  url: z.string().nullable(),
  publishedAt: Time,
  score: z.number().int().min(1).max(10),
  reason: z.string(),
  tags: z.array(Tag), // may be empty
});

export const Report = z.strictObject({
  period: Period,
  date: Day, // the day the period ends on
  latest: Day, // the most recent date with data: where the reader's "today" starts
  window: z.strictObject({ start: Time, end: Time }),
  // The period's days, oldest first: 1 for daily, 7 for weekly. Each runs 06:00 → 06:00 UTC
  // and is named after the date it ends on.
  days: z.array(Day),
  tag: Tag.nullable(), // the tag filter, if any
  counts: z.strictObject({
    stories: Count, // stories with 2+ sources (weekly: including those active on one day only)
    weak: Count, // single-source stories
  }),
  tags: z.array(z.strictObject({ tag: Tag, stories: Count })), // every tag with stories in the period, most first
  sections: z.array(Section), // best-ranked first; low-relevance always last
  // Not narrowed by the tag filter: the page decides which to show.
  outside: z.strictObject({
    total: Count, // relevant items outside stories in the period
    items: z.array(OutsideItem), // the ones scoring 7+, highest first
  }),
});

// ── story page: GET /stories/:id ────────────────────────────────────────

export const StoryItem = z.strictObject({
  id: z.string(), // '<kind>:<id>'
  kind: ItemKind,
  role: z.enum(['evidence', 'restatement']), // restatement = repeats facts already in the story
  source: z.string(),
  sourceType: SourceType,
  text: z.string(),
  url: z.string().nullable(),
  publishedAt: Time,
  note: z.string().nullable(), // what this item added, written by the story update
  // Reddit comments: the post they were made under, so comments from one thread can be grouped.
  thread: z.strictObject({ id: z.string(), title: z.string().nullable(), url: z.string().nullable() }).nullable(),
});

export const StoryDetail = z.strictObject({
  id: z.number().int(),
  title: z.string(),
  summary: z.string().nullable(), // current version only
  status: z.enum(['open', 'closed']),
  firstSeen: Time,
  lastSeen: Time,
  tags: z.array(TagScore), // highest relevance first
  support: z.strictObject({
    newsSources: Count, // independent sources (evidence only), by type
    socialSources: Count,
    items: Count,
    evidence: Count,
    restatements: Count,
    bySource: z.array(z.strictObject({ source: z.string(), sourceType: SourceType, items: Count })), // most items first
    concentration: Concentration.nullable(),
    evidencePerDay: z.array(z.strictObject({ date: Day, count: Count })), // UTC days, first to last evidence
    activeDays: Count, // days with at least one evidence item
  }),
  items: z.array(StoryItem), // oldest first
});

export type Period = z.infer<typeof Period>;
export type Tag = z.infer<typeof Tag>;
export type TagScore = z.infer<typeof TagScore>;
export type SourceType = z.infer<typeof SourceType>;
export type Concentration = z.infer<typeof Concentration>;
export type ReportStory = z.infer<typeof ReportStory>;
export type WeakStory = z.infer<typeof WeakStory>;
export type Section = z.infer<typeof Section>;
export type OutsideItem = z.infer<typeof OutsideItem>;
export type Report = z.infer<typeof Report>;
export type StoryItem = z.infer<typeof StoryItem>;
export type StoryDetail = z.infer<typeof StoryDetail>;

// ── digests: the daily report of items (analyze/steps/report.ts), GET /digests and GET /digests/:date ──

export const DigestSummary = z.strictObject({
  id: z.number().int(),
  date: Day, // the day the report's window ends on
  createdAt: Time,
  items: Count,
  points: Count,
  sections: Count,
  summary: z.string(), // the day in brief; empty when the model could not write it
});

// One entry per date, newest first: the newest report of each date.
export const DigestList = z.strictObject({ digests: z.array(DigestSummary) });

export const Digest = z.strictObject({ id: z.number().int(), date: Day, createdAt: Time, report: ReportContent });

export type DigestSummary = z.infer<typeof DigestSummary>;
export type Digest = z.infer<typeof Digest>;

// ── weekly digests: the weekly report built from the daily ones (analyze/steps/weekly.ts), GET /weekly-digests and /weekly-digests/:date ──

export const WeeklyDigestSummary = z.strictObject({
  id: z.number().int(),
  weekEnd: Day, // the date of the last daily report in the week
  createdAt: Time,
  days: Count,
  points: Count, // daily points it was built from
  storylines: Count,
  sections: Count,
  summary: z.string(),
});

// One entry per week, newest first: the newest report of each week.
export const WeeklyDigestList = z.strictObject({ digests: z.array(WeeklyDigestSummary) });

// A storyline refers to daily points by (digestId, pointId); `points` says what each one is, so a page can name and link it.
// Keyed "<digestId>/<pointId>".
export const WeeklyDigest = z.strictObject({
  id: z.number().int(),
  weekEnd: Day,
  createdAt: Time,
  report: WeeklyContent,
  // sources: the distinct items behind the daily point, by kind (Reddit counts posts and comments; chan is 4chan posts; forums is LessWrong and EA Forum comments).
  // items: those items, to link straight to each source (most important first).
  points: z.record(
    z.string(),
    z.strictObject({
      date: Day,
      headline: z.string(),
      sources: z.strictObject({ news: Count, tweets: Count, reddit: Count, chan: Count, forums: Count.optional() }),
      items: z.array(
        z.strictObject({
          key: z.string(), // "<daily digest id>/<item key>": what a citation in the weekly refers to
          kind: z.enum(['news_article', 'reddit_post', 'reddit_comment', 'tweet', 'chan_post', 'forum_comment']),
          source: z.string(),
          title: z.string(), // the item's title, or the start of its summary when it has none (tweets, comments)
          url: z.string().nullable(),
          discussionUrl: z.string().nullable(),
          urlFoundBy: z.literal('search').optional(), // `url` was found by a web search and picked by a model: to be checked
          publishedAt: Time,
          importance: z.number().int().min(1).max(10),
        }),
      ),
    }),
  ),
});

export type WeeklyDigestSummary = z.infer<typeof WeeklyDigestSummary>;
export type WeeklyDigest = z.infer<typeof WeeklyDigest>;

// ── settings: the Twitter accounts and lists we follow ───────────────────

export const TwitterAccount = z.strictObject({
  username: z.string(), // without @, as Twitter spells it
  lists: z.array(z.string()), // sorted
  tier: z.number().int().min(0).max(2), // 0 = checked every few minutes … 2 = at most once a day
  status: z.enum(['active', 'paused', 'not_found']),
  nextPollAt: Time, // when it is checked next (a paused or not_found account is not)
  intervalSeconds: Count, // the pause between checks now; it adapts to how much the account posts
  lastError: z.string().nullable(), // why the last check failed, if it did
});
export const TwitterAccountList = z.strictObject({ accounts: z.array(TwitterAccount) });

export const TwitterList = z.strictObject({
  name: z.string(),
  count: Count,
  tier: z.number().int().min(0).max(2), // what an account is checked at because of this list alone
  members: z.array(z.string()),
});
export const TwitterListList = z.strictObject({ lists: z.array(TwitterList) });

// POST /twitter/accounts
export const TwitterAddResult = z.strictObject({
  added: z.array(z.string()), // new accounts
  existing: z.array(z.string()), // already followed (they only gain the list, if one was given)
  invalid: z.array(z.string()), // what could not be read as a username, as typed
});
// PUT /twitter/lists/:name
export const TwitterReplaceResult = z.strictObject({
  added: z.array(z.string()), // not followed before, followed now
  joined: z.array(z.string()), // followed, now in the list
  left: z.array(z.string()), // were in the list, no longer (still followed)
});

export type TwitterAccount = z.infer<typeof TwitterAccount>;
export type TwitterList = z.infer<typeof TwitterList>;
export type TwitterAddResult = z.infer<typeof TwitterAddResult>;
export type TwitterReplaceResult = z.infer<typeof TwitterReplaceResult>;

// ── asks: a question put to the tweets of a list (analyze/steps/ask.ts, docs/designs/twitter-ask.html) ──

export const AskStatus = z.enum(['queued', 'filtering', 'summarizing', 'done', 'failed', 'cancelled']);

export const TwitterAskSummary = z.strictObject({
  id: z.number().int(),
  createdAt: Time,
  filterQuestion: z.string(),
  summaryQuestion: z.string(),
  list: z.string().nullable(),
  usernames: z.array(z.string()),
  windowStart: Time,
  windowEnd: Time,
  status: AskStatus,
  total: Count, // distinct tweets in the ask (a retweet counts as its original)
  processed: Count, // judged so far
  passed: Count,
  estimateUsd: z.number(),
  costUsd: z.number(),
  error: z.string().nullable(),
});

// A tweet the filter let through, with the reason it gave.
export const TwitterAskMatch = z.strictObject({
  key: z.string(), // "t123": what the summary cites
  account: z.string(),
  author: z.string().nullable(),
  body: z.string().nullable(),
  url: z.string().nullable(),
  publishedAt: Time,
  reason: z.string().nullable(),
});

export const TwitterAskResult = z.strictObject({
  summary: z.string(), // paragraphs; "[t123]" marks the tweet behind a sentence
  used: Count, // tweets the summary was written from (the newest that passed, at most 400)
  passed: Count,
  sources: z.array(
    z.strictObject({
      key: z.string(),
      account: z.string(),
      url: z.string().nullable(),
      publishedAt: Time,
      text: z.string(),
    }),
  ),
});

export const TwitterAsk = z.strictObject({
  ...TwitterAskSummary.shape,
  result: TwitterAskResult.nullable(),
  matches: z.array(TwitterAskMatch), // the newest 100 that passed so far
});
export const TwitterAskList = z.strictObject({ asks: z.array(TwitterAskSummary) });
export const TwitterAskCreated = z.strictObject({ id: z.number().int(), total: Count, estimateUsd: z.number() });

export type TwitterAskSummary = z.infer<typeof TwitterAskSummary>;
export type TwitterAsk = z.infer<typeof TwitterAsk>;

// ── lookups: "this happened, what do we have about it?" (analyze/steps/lookup.ts) ──

export const LookupStatus = z.enum(['queued', 'working', 'done', 'failed', 'cancelled']);

export const LookupSummary = z.strictObject({
  id: z.number().int(),
  createdAt: Time,
  description: z.string(),
  days: z.number().int(),
  status: LookupStatus,
  found: Count, // items the search handed to the model
  costUsd: z.number(),
  error: z.string().nullable(),
});

// An item the search found: what the model read, and where to read it.
export const LookupItem = z.strictObject({
  key: z.string(), // n12, p3, c9, t5, x7: what the answer cites
  kind: ItemKind,
  source: z.string(), // the feed, "r/subreddit", "@author" or "4chan/board"
  title: z.string().nullable(),
  summary: z.string(), // the stage 2 summary (a model's, not the original text)
  url: z.string().nullable(),
  discussionUrl: z.string().nullable(),
  publishedAt: Time,
  lang: z.string().nullable(),
  similarity: z.number().nullable(), // cosine to the description; null when only the word search found it
  copies: z.number().int().min(1), // 1, or how many items had this same headline (syndicated copies are shown once)
  cited: z.boolean(), // the answer cites it
});

export const LookupResult = z.strictObject({
  summary: z.string(), // "## " headings, paragraphs and "- " lines; "[n12]" marks the item behind a sentence
  items: z.array(LookupItem), // newest first
});

export const Lookup = z.strictObject({ ...LookupSummary.shape, result: LookupResult.nullable() });
export const LookupList = z.strictObject({ lookups: z.array(LookupSummary) });
export const LookupCreated = z.strictObject({ id: z.number().int() });

export type LookupSummary = z.infer<typeof LookupSummary>;
export type LookupItem = z.infer<typeof LookupItem>;
export type Lookup = z.infer<typeof Lookup>;

// ── research: a question answered by several searches of our items and the web (analyze/research/, docs/designs/deep-research.md) ──

// 'waiting': a supervised session that has finished a round and waits for the person who asked (docs/designs/research-session.md).
export const ResearchStatus = z.enum(['queued', 'working', 'waiting', 'done', 'failed', 'cancelled']);
export const ResearchMode = z.enum(['auto', 'supervised']);

export const ResearchSummary = z.strictObject({
  id: z.number().int(),
  createdAt: Time,
  question: z.string(),
  days: z.number().int(),
  capUsd: z.number().nullable(), // the most the run may spend; null: no limit (new runs have none, the earlier ones keep theirs)
  mode: ResearchMode, // auto goes from round to round to the report; supervised waits after every round
  round: z.number().int(), // rounds done
  createdByName: z.string().nullable(), // who asked (null for runs made before this was kept)
  status: ResearchStatus,
  partial: z.boolean(), // the report was written after the cap was reached (or without searching)
  costUsd: z.number(),
  error: z.string().nullable(),
});

// The trace: what happened, in order, each with the money spent so far. The same events analyze/research/loop.ts emits.
const Step = { at: Time, spent: z.number() };
// What happened inside a tool call, for "Show internals" on the research page (analyze/research/tools.ts ToolDetail).
const ItemsDetail = z.strictObject({
  kind: z.literal('items'), // search_items
  window: z.number().int(), // days back
  terms: z.array(z.string()), // the words the word search looked for
  embedMs: z.number(),
  vector: z.strictObject({
    ms: z.number(),
    candidates: z.number().int(), // the nearest by meaning
    best: z.number().nullable(), // their similarity, closest first
    worst: z.number().nullable(),
  }),
  words: z.strictObject({ ms: z.number(), candidates: z.number().int() }),
  merge: z.strictObject({ bar: z.number(), kept: z.number().int() }), // the similarity bar, and how many items passed it
  collapse: z.strictObject({ before: z.number().int(), after: z.number().int() }), // copies of one headline merged
  returned: z.number().int(),
  items: z.array(
    z.strictObject({
      key: z.string(),
      similarity: z.number().nullable(),
      via: z.enum(['meaning', 'words', 'both']),
      copies: z.number().int(),
    }),
  ),
});
const WebDetail = z.strictObject({
  kind: z.literal('web'), // web_search
  ms: z.number(),
  results: z.array(z.strictObject({ key: z.string(), host: z.string() })),
});
const TalkSearchDetail = z.strictObject({
  kind: z.literal('talk'), // search_discussions
  ms: z.number(),
  terms: z.array(z.string()), // the words the search looked for
  candidates: z.strictObject({ reddit: z.number().int(), twitter: z.number().int(), '4chan': z.number().int() }), // matches per source, before the posts with too few of the words were dropped
  slow: z.array(z.string()).optional(), // sources whose search took too long and is missing (absent in runs made before this was recorded)
  returned: z.number().int(),
  results: z.array(z.strictObject({ key: z.string(), source: z.string() })),
});
const ThreadDetail = z.strictObject({
  kind: z.literal('thread'), // read_thread
  ms: z.number(),
  source: z.string(), // r/singularity, @name, 4chan/pol
  entries: z.number().int(), // comments or replies it showed
});
export const ResearchToolDetail = z.discriminatedUnion('kind', [
  ItemsDetail,
  WebDetail,
  TalkSearchDetail,
  ThreadDetail,
]);

export const ResearchStep = z.discriminatedUnion('kind', [
  z.strictObject({
    ...Step,
    kind: z.literal('start'),
    question: z.string(),
    days: z.number().int(),
    capUsd: z.number().nullable(),
  }),
  z.strictObject({ ...Step, kind: z.literal('plan'), text: z.string() }), // what the main model says it will find out
  z.strictObject({
    ...Step,
    kind: z.literal('delegate'),
    id: z.number().int(),
    question: z.string(),
    why: z.string().optional(),
  }), // a search is handed out
  z.strictObject({
    ...Step,
    kind: z.literal('tool'), // a search called a tool: search_items, web_search, search_discussions or read_thread
    delegate: z.number().int(),
    name: z.string(),
    query: z.string(),
    found: z.array(z.string()), // the keys it got back
    ms: z.number().optional(), // how long the call took
    detail: ResearchToolDetail.optional(), // what happened inside it (runs made before this was recorded have none)
  }),
  z.strictObject({
    ...Step,
    kind: z.literal('model'), // one model turn
    role: z.enum(['orchestrator', 'searcher']), // the main model, or a searcher
    delegate: z.number().int().optional(), // the search, for a searcher's turn
    model: z.string().optional(),
    ms: z.number(),
    inputTokens: z.number().int(),
    outputTokens: z.number().int(),
    costUsd: z.number(),
    toolCalls: z.number().int(), // how many tools it asked for
    thought: z.string().optional(), // a searcher's own words before its tool calls: why it uses them (absent in runs made before this was recorded)
  }),
  z.strictObject({ ...Step, kind: z.literal('findings'), delegate: z.number().int(), text: z.string() }),
  z.strictObject({ ...Step, kind: z.literal('round'), round: z.number().int() }), // a round starts
  z.strictObject({ ...Step, kind: z.literal('interim'), round: z.number().int(), text: z.string() }), // the short report so far, after a supervised round
  z.strictObject({
    ...Step,
    kind: z.literal('leads'),
    round: z.number().int(),
    leads: z.array(z.lazy(() => ResearchLead)),
  }), // what a round could not check
  z.strictObject({ ...Step, kind: z.literal('budget'), message: z.string() }),
  z.strictObject({ ...Step, kind: z.literal('report'), partial: z.boolean(), removedCitations: z.number().int() }),
]);

export const ResearchWeb = z.strictObject({
  key: z.string(), // w1, w2: what the report cites
  title: z.string(),
  url: z.string(),
  description: z.string(), // all the model saw of the page: a search result's description, not the page
  cited: z.boolean(),
});

// What a person wrote in a discussion, as the searchers read it. Never reviewed; the report may cite it only in its own section.
export const ResearchTalk = z.strictObject({
  key: z.string(), // d1, d2: what the report cites
  kind: z.string(), // reddit_post | reddit_comment | tweet | chan_post | forum_comment
  source: z.string(), // r/singularity, @name, 4chan/pol
  author: z.string().nullable(),
  title: z.string().nullable(),
  text: z.string(), // as written
  url: z.string().nullable(),
  publishedAt: Time,
  cited: z.boolean(),
});

export const ResearchReport = z.strictObject({
  text: z.string(), // "## " headings, paragraphs and "- " lines; "[n12]" marks one of our items, "[w3]" a web page, "[d4]" a discussion (unreviewed)
  items: z.array(LookupItem), // every item the model was shown, the cited ones marked
  web: z.array(ResearchWeb),
  talk: z.array(ResearchTalk).optional(), // discussions the model was shown (runs made before discussions existed have none)
  removed: z.number().int(), // citations of things the run never retrieved, taken out
  misplaced: z.number().int().optional(), // (absent in older runs) [d..] marks taken out because they stood outside the section for what people say
  // A person edited the text (PUT /research/:id/report). `original` is what the model wrote, kept so the edit can be undone; `edited` is who and when.
  // `removed` and `misplaced` above stay what the model's own text had taken out.
  original: z.string().optional(),
  edited: z.strictObject({ at: Time, by: z.string() }).optional(),
});

// Something a searcher saw and could not check, and what the main model would do about it if the person leaves it to it.
export const ResearchLead = z.strictObject({
  id: z.string(), // L1, L2, ...
  round: z.number().int(), // the round that raised it
  delegate: z.number().int(),
  text: z.string(),
  keys: z.array(z.string()), // the sources it came from: d2, n31
  suggestion: z.enum(['follow', 'skip']), // older runs: the main model's own suggestion (new leads: always follow)
  why: z.string(), // older runs: why
  matters: z.string().optional(), // what the lead would change in the answer if it were true
  howToCheck: z.string().optional(), // what would confirm or refute it
  manual: z.boolean().optional(), // added by the analyst, not raised by a searcher
});
export const LeadChoice = z.enum(['follow', 'agent', 'drop']);

// What a person did to a session, kept in order (research_commands).
export const ResearchCommand = z.strictObject({
  id: z.number().int(),
  kind: z.string(), // lead_choice | continue | write_report
  args: z.record(z.string(), z.unknown()),
  actor: z.string(), // the person's email, or 'system'
  createdAt: Time,
  appliedAt: Time.nullable(), // null until the round that used it has been saved
  error: z.string().nullable(),
});

// A supervised session as the page needs it while it waits.
// A check the person asked for on one lead: one small search, run on its own, whose findings wait for the person to use or discard them.
export const ResearchCheck = z.strictObject({
  id: z.number().int(),
  lead: z.string().nullable(), // the lead's id; null for an agent the person sent to find something out
  question: z.string().nullable(), // what the person asked that agent to find out, in their words (null for a check of a lead)
  status: z.enum(['queued', 'working', 'done', 'failed']),
  decision: z.enum(['use', 'discard']).nullable(), // null: not decided yet
  usedAs: z.enum(['agent', 'leads', 'both']).nullable(), // when used: given to the main agent, turned into leads, or both
  findings: z.string().nullable(), // what the searcher wrote, with the keys
  found: z.strictObject({ items: z.array(LookupItem), web: z.array(ResearchWeb), talk: z.array(ResearchTalk) }), // what it retrieved that the session did not have
  calls: z.array(z.strictObject({ name: z.string(), query: z.string(), found: z.number().int() })), // the tool calls it made so far
  costUsd: z.number(),
  error: z.string().nullable(),
  createdAt: Time,
});

export const ResearchSession = z.strictObject({
  checks: z.array(ResearchCheck), // the checks asked for, of the round the session is at
  maxRounds: z.number().int(),
  leads: z.array(ResearchLead), // every lead of every round
  starred: z.array(z.string()), // the keys of the evidence the person starred as important
  choices: z.record(z.string(), LeadChoice), // the person's current choice for each lead of the last round (absent: left to the agent)
  commands: z.array(ResearchCommand),
  evidence: z.strictObject({ items: z.array(LookupItem), web: z.array(ResearchWeb), talk: z.array(ResearchTalk) }), // everything the model was shown, none cited yet
  canContinue: z.boolean(), // another round is possible: rounds and money are left
  waitingSince: Time.nullable(),
  closesAt: Time.nullable(), // when a session nobody touches is closed and its report written
  mayAct: z.boolean(), // the person reading may steer it: who asked, or an administrator
});

// A question a person asked about a run, and the answer from what the run holds (analyze/research/answer.ts); no new search.
export const ResearchQuestion = z.strictObject({
  id: z.number().int(),
  question: z.string(),
  status: z.enum(['queued', 'working', 'done', 'failed']),
  answer: z.string().nullable(), // "[n12]" marks a source of the run, "[d4]" what a person wrote
  removed: z.number().int(), // citations of the answer taken out because the run never retrieved them
  costUsd: z.number(),
  error: z.string().nullable(),
  askedBy: z.string().nullable(),
  createdAt: Time,
  answeredAt: Time.nullable(),
});
export const ResearchQuestionBody = z.strictObject({ question: z.string().trim().min(5).max(500) });
export const ResearchQuestionAsked = z.strictObject({ id: z.number().int(), questionId: z.number().int() });

export const Research = z.strictObject({
  ...ResearchSummary.shape,
  steps: z.array(ResearchStep),
  report: ResearchReport.nullable(),
  session: ResearchSession.nullable(), // null for an automatic run
  mayEdit: z.boolean(), // the person reading may edit the report: who asked, or an administrator
  questions: z.array(ResearchQuestion), // the questions asked about the run, oldest first
});

// A command from the page: change the choice for a lead, start the next round, or write the report now.
export const ResearchCommandBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('lead_choice'), lead: z.string().min(1).max(20), choice: LeadChoice }),
  z.strictObject({ kind: z.literal('continue') }),
  z.strictObject({ kind: z.literal('write_report') }),
]);
// The text of a finished report as a person edited it. Its citations are checked again (analyze/research/cite.ts: recheckReport).
export const ResearchReportBody = z.strictObject({ text: z.string().trim().min(20).max(20_000) });
// What the check took out of the saved text: keys the run never retrieved, and [d..] marks outside the section for what people say.
export const ResearchReportSaved = z.strictObject({
  id: z.number().int(),
  removed: z.number().int(),
  misplaced: z.number().int(),
});

// A lead the analyst adds by hand, with the same notes an agent's lead has.
export const ResearchLeadBody = z.strictObject({
  text: z.string().trim().min(5).max(500),
  matters: z.string().trim().max(500).optional(),
  howToCheck: z.string().trim().max(500).optional(),
});
// A search by hand over our own data: the words, and where to look. Items are searched by meaning and by words together; discussions by words.
export const ResearchSearchBody = z.strictObject({
  query: z.string().trim().min(3).max(300),
  source: z.enum(['items', 'discussions']),
  mode: z.enum(['both', 'words', 'meaning']).default('both'), // items only: by meaning and words, by words only, by meaning only
  days: z.number().int().min(1).max(90).optional(), // how far back to look; the session's own window when left out
});
export const ResearchFoundTalk = z.strictObject({
  ref: z.string(), // what to send back to attach it (reddit_post:12)
  key: z.string().nullable(), // its d key when the session already has it
  kind: z.string(),
  source: z.string(),
  author: z.string().nullable(),
  title: z.string().nullable(),
  text: z.string(),
  url: z.string().nullable(),
  publishedAt: Time,
});
export const ResearchSearchResult = z.strictObject({
  days: z.number().int(), // how far back it looked, so the page can say so (and offer a wider search)
  items: z.array(LookupItem), // `key` is the ref
  talk: z.array(ResearchFoundTalk),
});
// What to attach: results of the latest search by hand, or keys the session already has (to attach them to a lead).
// Star or unstar one source of the evidence: the main model is told to weigh it and the report to account for it.
export const ResearchStarBody = z.strictObject({ key: z.string().min(1).max(40), starred: z.boolean() });
export const ResearchRefsBody = z.strictObject({ refs: z.array(z.string().min(1).max(60)).min(1).max(10) });
// A check of a lead, or an agent sent to find something out in the person's own words.
export const ResearchCheckBody = z.union([
  z.strictObject({ lead: z.string().min(1).max(20) }),
  z.strictObject({ question: z.string().trim().min(5).max(500) }),
]);
// Using a finished check: `as` says how. 'agent' (the default): its sources join the evidence and the main model is told what it found. 'leads': its sources join
// the evidence and each "Worth following:" line of its findings becomes a lead. 'both'.
export const ResearchCheckDecision = z.strictObject({
  decision: z.enum(['use', 'discard']),
  as: z.enum(['agent', 'leads', 'both']).optional(),
});
export const ResearchList = z.strictObject({ runs: z.array(ResearchSummary) });
export const ResearchCreated = z.strictObject({ id: z.number().int() });

export type ResearchSummary = z.infer<typeof ResearchSummary>;
export type ResearchLead = z.infer<typeof ResearchLead>;
export type ResearchLeadBody = z.infer<typeof ResearchLeadBody>;
export type ResearchQuestion = z.infer<typeof ResearchQuestion>;
export type ResearchQuestionBody = z.infer<typeof ResearchQuestionBody>;
export type ResearchReportBody = z.infer<typeof ResearchReportBody>;
export type ResearchReportSaved = z.infer<typeof ResearchReportSaved>;
export type ResearchStarBody = z.infer<typeof ResearchStarBody>;
export type ResearchSearchBody = z.infer<typeof ResearchSearchBody>;
export type ResearchSearchResult = z.infer<typeof ResearchSearchResult>;
export type ResearchCheck = z.infer<typeof ResearchCheck>;
export type ResearchCheckBody = z.infer<typeof ResearchCheckBody>;
export type ResearchCheckDecision = z.infer<typeof ResearchCheckDecision>;
export type ResearchSession = z.infer<typeof ResearchSession>;
export type ResearchCommandBody = z.infer<typeof ResearchCommandBody>;
export type ResearchStep = z.infer<typeof ResearchStep>;
export type ResearchToolDetail = z.infer<typeof ResearchToolDetail>;
export type Research = z.infer<typeof Research>;

// ── browsing: GET /items, the stored items of every source, newest first ─────────────────────────────

export const BrowseItem = z.strictObject({
  key: z.string(), // n12, p3, c9, t5, x7: the kind's letter and the id, as the reports and the asks cite them
  kind: ItemKind,
  source: z.string(), // the feed, "r/subreddit", "@author" or "4chan/board"
  title: z.string().nullable(),
  body: z.string().nullable(), // the start of the text (at most 1,500 characters)
  author: z.string().nullable(),
  context: z.string().nullable(), // what a comment or reply answers (its post's title, its thread's subject), or "retweeted by @x"
  url: z.string().nullable(),
  publishedAt: Time,
  lang: z.string().nullable(),
});
export const BrowseItemList = z.strictObject({ items: z.array(BrowseItem) });
export type BrowseItem = z.infer<typeof BrowseItem>;

// ── the map: GET /map, the countries the analysis found items about; GET /map/:code, the top items of one ─────────

export const MapCountry = z.strictObject({
  code: z.string(), // ISO 3166 alpha-3, as the analysis tags it: "IRN"
  numeric: z.string().nullable(), // the ISO number the map's outlines are drawn with ("364"); null for a code with no outline
  name: z.string(),
  items: z.number().int(), // items that passed stage 2 in the period
  level: z.enum(['low', 'medium', 'high', 'critical']), // how severe, by the rules of api/map-level.ts
  maxImportance: z.number().int(), // the highest importance among its items, 1–10
  sources: z.number().int(), // independent sources that rated an item 9 or 10 in the recent days
  headline: z.string().nullable(), // its most important item: the title, or the start of the summary
});
export const MapResponse = z.strictObject({
  days: z.number().int(),
  criticalSources: z.number().int(), // the rule of Critical: this many independent sources rating 9–10 ...
  criticalDays: z.number().int(), // ... in these last days
  countries: z.array(MapCountry),
});
export type MapCountry = z.infer<typeof MapCountry>;
export type MapResponse = z.infer<typeof MapResponse>;

export const MapCountryItem = z.strictObject({
  id: z.number().int(), // the analysis queue's id of the item
  kind: ItemKind,
  source: z.string(),
  title: z.string().nullable(),
  summary: z.string(),
  importance: z.number().int(),
  publishedAt: Time,
  url: z.string().nullable(),
  discussionUrl: z.string().nullable(),
});
// A place the items of a country name below country level (docs/designs/map-places.md), counted over the items the panel lists.
export const MapPlace = z.strictObject({
  key: z.string(), // `<kind>:<name key>`, api/map-place.ts: what ?place= takes
  name: z.string(), // as most often written
  kind: z.enum(['city', 'region', 'water', 'facility', 'other']),
  country: z.string(), // ISO alpha-3 of the country the place is in, as most often said; empty when none or unsure: it may not be the country picked
  items: z.number().int(), // items of the country (in the period) that say what happens there
  maxImportance: z.number().int(),
});
export const MapCountryResponse = z.strictObject({
  days: z.number().int(),
  country: z.string(),
  name: z.string(),
  place: z.string().nullable(), // the key the items are filtered by, if any
  places: z.array(MapPlace), // the most named, by items
  items: z.array(MapCountryItem),
});
export type MapPlace = z.infer<typeof MapPlace>;
export type MapCountryItem = z.infer<typeof MapCountryItem>;
export type MapCountryResponse = z.infer<typeof MapCountryResponse>;

// ── possibly new: GET /possibly-new, the kept items that nothing earlier resembles (docs/designs/new-kind.md) ──────────────────────────

// A flagged item: its card (as the map lists it), how alike its closest earlier kept item is (cosine, 1 is the same text), and that earlier item.
export const PossiblyNewItem = MapCountryItem.extend({
  similarity: z.number(),
  nearest: MapCountryItem.nullable(), // null when the earlier item has since been deleted
});
export const PossiblyNewResponse = z.strictObject({
  days: z.number().int(),
  share: z.number(), // the rule: the top this share by novelty of the last baselineDays days, among items rated minImportance or more
  minImportance: z.number().int(),
  baselineDays: z.number().int(),
  items: z.array(PossiblyNewItem),
});
export type PossiblyNewItem = z.infer<typeof PossiblyNewItem>;
export type PossiblyNewResponse = z.infer<typeof PossiblyNewResponse>;

// ── countries: GET /country-leads, what people in a country are talking about that the daily report does not have yet (docs/designs/early-signals.md) ──
// A lead is written by a model from a day's sample of the country's Reddit comments: a claim of commenters, not a fact, and the page says so.
// `related` are the report's own items it adds to (coverage 'related'); a lead the report already covers is never written.
export const CountryLeadRelated = z.strictObject({
  id: z.number().int(), // the analysis queue's id of the kept item
  title: z.string().nullable(),
  summary: z.string(),
  url: z.string().nullable(),
});
// A comment behind a lead: other people's text, so analysts only (the page is).
export const CountryEvidence = z.strictObject({
  id: z.number().int(), // reddit_comments.id
  source: z.string(), // r/brasil
  url: z.string().nullable(),
  excerpt: z.string(),
});
export const CountryLead = z.strictObject({
  id: z.string(),
  headline: z.string(),
  summary: z.string(),
  whyItMatters: z.string(),
  importance: z.number().int(), // 1 to 10, as stage 2 rates an item
  confidence: z.enum(['low', 'medium', 'high']),
  coverage: z.enum(['related', 'new']),
  related: z.array(CountryLeadRelated),
  evidence: z.array(CountryEvidence), // the comments behind it, the ones the model named
});
export const CountryLeads = z.strictObject({
  code: z.string(), // ISO alpha-3
  name: z.string(),
  leads: z.array(CountryLead),
});
export const CountryLeadsResponse = z.strictObject({
  date: z.string(), // the UTC day, YYYY-MM-DD
  dates: z.array(z.string()), // every day that has leads, oldest first: what the page's arrows move between
  countries: z.array(CountryLeads), // the busiest first (by the importance of their best lead); a country with no leads is not in it
});
export type CountryEvidence = z.infer<typeof CountryEvidence>;
export type CountryLeadRelated = z.infer<typeof CountryLeadRelated>;
export type CountryLead = z.infer<typeof CountryLead>;
export type CountryLeads = z.infer<typeof CountryLeads>;
export type CountryLeadsResponse = z.infer<typeof CountryLeadsResponse>;

// ── possibly new on 4chan: GET /possibly-new-chan, the first posts of threads that nothing earlier resembles, no model having judged them ──
// Analysts only: the text is 4chan's own, as written, not a summary. `nearest` is the closest earlier thing (a kept item or an earlier opener).
export const ChanNearest = z.strictObject({
  source: z.string(),
  title: z.string().nullable(),
  text: z.string(),
  url: z.string().nullable(),
  publishedAt: z.string(),
});
export const ChanNewItem = z.strictObject({
  id: z.number().int(),
  board: z.string(),
  subject: z.string().nullable(),
  text: z.string(),
  url: z.string().nullable(),
  publishedAt: z.string(),
  similarity: z.number(),
  nearest: ChanNearest.nullable(),
});
export const ChanNewResponse = z.strictObject({
  days: z.number().int(),
  share: z.number(), // the rule: the top this share by novelty of the last baselineDays days
  baselineDays: z.number().int(),
  items: z.array(ChanNewItem),
});
export type ChanNewItem = z.infer<typeof ChanNewItem>;
export type ChanNewResponse = z.infer<typeof ChanNewResponse>;

// ── the login: GET /me, who the cookie of the request belongs to ──────────────────────────────────────

// `admin` is role === 'admin', for the pages' convenience.
export const MeResponse = z.strictObject({
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  admin: z.boolean(),
});
export type MeResponse = z.infer<typeof MeResponse>;

// ── the Users screen: GET /users, PATCH /users/:id, POST /users/:id/ban and /unban ───────────────────────

export const ApiUser = z.strictObject({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  banned: z.boolean(),
  banReason: z.string().nullable(),
  createdAt: Time,
});
export const ApiUserList = z.strictObject({ users: z.array(ApiUser) });
export type ApiUser = z.infer<typeof ApiUser>;

// ── Settings → Analysis: GET /analysis-settings, what the analysis runs with now (read only; api/analysis-settings.ts) ──

// `spend`: what the calls behind a setting cost, in dollars (UTC today, and the last 7 days); null for a setting that makes no calls.
export const AnalysisSetting = z.strictObject({
  label: z.string(),
  value: z.string(),
  info: z.string(),
  spend: z.strictObject({ today: z.number(), week: z.number() }).nullable(),
  // The name in analyze/config.ts's MODELS when the value is a model a person can change (OpenRouter's id), else null.
  key: z.string().nullable(),
  pin: z.array(z.string()).nullable(), // for a model: the hosts it is pinned to (analyze/lib/routing.ts); null: no pin
  changed: z.strictObject({ by: z.string(), at: Time }).nullable(), // set on this page by whom and when; null: as .env and config.ts say
});
export const AnalysisSettingsSection = z.strictObject({ title: z.string(), settings: z.array(AnalysisSetting) });
export const AnalysisSettings = z.strictObject({ sections: z.array(AnalysisSettingsSection) });
export type AnalysisSettings = z.infer<typeof AnalysisSettings>;

// ── Settings → Analysis: GET /models, the models a setting could use (OpenRouter's list, filtered; api/models.ts) ──

export const ModelOption = z.strictObject({
  id: z.string(), // OpenRouter's id, e.g. deepseek/deepseek-v4-flash: what the settings hold
  name: z.string(),
  inputPerMillion: z.number(), // dollars per million input tokens
  outputPerMillion: z.number(),
  contextLength: z.number(),
});
export const ModelList = z.strictObject({ models: z.array(ModelOption) });
export type ModelOption = z.infer<typeof ModelOption>;

// A host of a model (OpenRouter's endpoints list) and whether the rule suggests pinning to it (api/model-hosts.ts).
export const ModelHost = z.strictObject({
  name: z.string(), // the part of OpenRouter's tag before the "/": what a pin names
  inputPerMillion: z.number(),
  quantization: z.string(),
  uptimeDay: z.number(), // percent, last 24 hours
  up: z.boolean(), // its status now is the best one
  structured: z.boolean(), // supports structured outputs: every call here needs it
  suggested: z.boolean(),
});
// pin: whether a pin is suggested at all. A model with few hosts (the OpenAI ones) has no use for one.
export const ModelHosts = z.strictObject({ model: z.string(), pin: z.boolean(), hosts: z.array(ModelHost) });
export type ModelHost = z.infer<typeof ModelHost>;
export type ModelHosts = z.infer<typeof ModelHosts>;

// PUT /analysis-settings/models/:key. hosts: null leaves the pin to the defaults (analyze/lib/routing.ts), a list pins to those hosts, [] pins none.
export const SetModelBody = z.strictObject({
  model: z.string().min(1).max(200),
  hosts: z
    .array(z.string().regex(/^[A-Za-z0-9._-]{1,60}$/))
    .max(20)
    .nullable(),
});

// ── Settings → Analysis: GET /analysis-settings/usage, what each kind of item costs and yields (api/analysis-usage.ts) ──

// Items that were queued in the last `days` days, by kind: judged and passed at stage 1, judged and passed (kept) at stage 2. estimateUsd is an
// estimate: the cost of the two stages is recorded by stage, not by item, so it is split between the kinds. perKeptUsd: estimateUsd / passed2.
export const AnalysisUsageKind = z.strictObject({
  kind: z.string(),
  judged1: z.number().int(),
  passed1: z.number().int(),
  judged2: z.number().int(),
  passed2: z.number().int(),
  estimateUsd: z.number(),
  perKeptUsd: z.number().nullable(),
});
// at: when the counts were made (they are kept for ten minutes); null with no database.
export const AnalysisUsage = z.strictObject({
  days: z.number().int(),
  at: Time.nullable(),
  kinds: z.array(AnalysisUsageKind),
});
export type AnalysisUsage = z.infer<typeof AnalysisUsage>;
