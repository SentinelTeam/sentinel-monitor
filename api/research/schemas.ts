// The shapes of /research: a run, its trace, its report, and what a person sends to steer it.
import { z } from 'zod';
import { RESEARCH } from '../../analyze/config';
import { Time } from '../lib/schemas';
import { LookupItem } from '../lookups/schemas';

// 'waiting': a supervised session that has finished a round and waits for the person who asked (docs/designs/research-session.md).
export const ResearchStatus = z.enum(['queued', 'working', 'waiting', 'done', 'failed', 'cancelled']);
export const ResearchMode = z.enum(['auto', 'supervised']);

export const ResearchSummary = z.strictObject({
  id: z.number().int(),
  createdAt: Time,
  question: z.string(),
  days: z.number().int(),
  capUsd: z.number().nullable(), // the most the run may spend; null: no limit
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
  // How the question is read, before the first search, and what the model would ask first. A supervised session waits on it at round 0.
  z.strictObject({ ...Step, kind: z.literal('reading'), text: z.string(), questions: z.array(z.string()) }),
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
  draft: z.string().nullable(), // the person's own document as it stands: what they pasted when they asked, or their draft as last saved; null: none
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
  used: z.boolean(), // the person gave this answer to the main agent: the next round, or the report, takes it into account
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
  // `reply`: what the person writes back about how the question was read, with the `continue` that starts the first round.
  z.strictObject({ kind: z.literal('continue'), reply: z.string().trim().max(1_000).optional() }),
  z.strictObject({ kind: z.literal('write_report') }),
  // The person's own document as they last saved it (empty: they have none any more). The main agent reads it before the next round and builds the report on it.
  z.strictObject({ kind: z.literal('draft'), text: z.string().trim().max(RESEARCH.draftMaxChars) }),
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
