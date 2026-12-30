// Settings for the analysis pipeline. Models can be overridden in .env without code changes.
import 'dotenv/config';
import type { Effort } from './lib/openrouter';

export const MODELS = {
  triage: process.env.MODEL_TRIAGE ?? 'deepseek/deepseek-v4-flash', // cheap: sees every item (DeepSeek on pinned hosts: analyze/lib/routing.ts)
  // The item-by-item pipeline (docs/designs/analysis-pipeline.md): stage 1 uses `triage`.
  review: process.env.MODEL_REVIEW ?? 'openai/gpt-6-sol', // stage 2: reads the full text
  report: process.env.MODEL_REPORT ?? 'openai/gpt-6-sol', // writes the daily report
  // Asks over a list of accounts (docs/designs/twitter-ask.md): a yes or no per tweet, then one summary.
  askFilter: process.env.MODEL_ASK_FILTER ?? 'deepseek/deepseek-v4-flash',
  askSummary: process.env.MODEL_ASK_SUMMARY ?? 'openai/gpt-6-sol',
  // The places an item names below country level (docs/designs/map-places.md): a list from a title and a summary, so the cheap model.
  places: process.env.MODEL_PLACES ?? 'deepseek/deepseek-v4-flash',
  // Picks the original article among a web search's results (analyze/steps/originals.ts): a title and a few lines per result, so the cheap model.
  original: process.env.MODEL_ORIGINAL ?? 'deepseek/deepseek-v4-flash',
  // Early signals (docs/designs/early-signals.md): reads a day's sample of a country's comments and writes leads, so judgement: the stage 2 model.
  signals: process.env.MODEL_SIGNALS ?? 'openai/gpt-6-sol',
  // Deep research (docs/designs/deep-research.md): the main model plans and writes the report (judgement); a searcher calls the tools, reads
  // pages and papers and writes findings. Both use the strong model for now: quality first, cost is tuned later (the searcher ran on
  // deepseek/deepseek-v4-flash before). A searcher's model must support tool calls on the hosts pinned in analyze/lib/routing.ts.
  research: process.env.MODEL_RESEARCH ?? 'openai/gpt-6-sol',
  researchSearch: process.env.MODEL_RESEARCH_SEARCH ?? 'openai/gpt-6-sol',
};

export const EFFORT: Record<keyof typeof MODELS, Effort> = {
  triage: 'low',
  review: 'low',
  report: 'medium',
  askFilter: 'low',
  askSummary: 'low',
  places: 'low',
  original: 'low',
  signals: 'medium',
  research: 'low', // the forecast jobs' readers (analyze/forecast/) use this one; a research run uses RESEARCH.effort
  researchSearch: 'low',
};

export const PROMPTS = {
  triageChan: 'triage-chan.v1',
  reviewChan: 'review-chan.v1',
  triage: 'triage.v2',
  review: 'review.v2',
  reportSection: 'report-section.v1',
  reportSummary: 'report-summary.v2',
  weeklySection: 'weekly-section.v2',
  weeklyGrouping: 'weekly-grouping.v1',
  weeklyStoryline: 'weekly-storyline.v2',
  weeklySummary: 'weekly-summary.v3',
  weeklyCited: 'weekly-cited-storyline.v2',
  weeklyBrief: 'weekly-brief.v1',
  weeklyTopicGrouping: 'weekly-topic-grouping.v1',
  weeklyTopicSummary: 'weekly-topic-summary.v2',
  weeklyTopicBrief: 'weekly-topic-brief.v1',
  askFilter: 'ask-filter.v1',
  askSummary: 'ask-summary.v1',
  lookup: 'lookup.v2',
  places: 'places.v1',
  original: 'original.v1',
  betterSource: 'better-source.v1',
  earlySignals: 'early-signals.v1',
  researchOrchestrator: 'research-orchestrator.v3',
  researchSearcher: 'research-searcher.v2',
  researchAnswer: 'research-answer.v1',
  researchReading: 'research-reading.v1',
  // Forecasting questions from a weekly storyline (analyze/forecast/questions.ts).
  forecastDraft: 'forecast-draft.v1',
  forecastRefine: 'forecast-refine.v1',
  forecastVerify: 'forecast-verify.v1',
  forecastBaseline: 'forecast-baseline.v1',
  forecastSame: 'forecast-same.v1', // do two questions ask the same thing (analyze/forecast/job.ts)
  // Settling a question after its deadline (analyze/forecast/resolve.ts): two readers' prompts, and the one that decides when they disagree.
  forecastResolve: 'forecast-resolve.v1',
  forecastResolveB: 'forecast-resolve-b.v1',
  forecastResolveDecide: 'forecast-resolve-decide.v1',
  forecastMonitorReport: 'forecast-monitor-report.v1', // what the monitor's data says about a question (analyze/forecast/monitor-report.ts)
};

// Desks. Every relevant item is tagged with one or more of these; the daily report has a section per desk.
export const TOPIC_SCOPES: Record<string, string> = {
  ai: 'AI capabilities, labs and model releases, AI safety and governance, compute and chips, AI misuse',
  military: 'armed conflict, military movements and exercises, weapons and arms transfers',
  nuclear: 'nuclear weapons, tests, doctrine, nuclear plants and materials',
  cyber: 'major cyberattacks, attacks on infrastructure, state hacking, critical vulnerabilities',
  biosecurity: 'outbreaks, pandemics, novel pathogens, biological weapons, lab safety',
  disasters: 'large natural or industrial disasters, extreme weather with large impact',
  finance: 'systemic financial or economic shocks, sanctions, trade restrictions',
  extremism: 'terrorism, violent extremism, political violence',
  disinfo: 'state influence operations and coordinated disinformation',
};
// Topic weeklies: the weekly report about one topic, made from the same daily reports. A daily point belongs to it when an item
// behind it has the topic's scope (whatever desk the daily put the point in); its storylines are sorted into the topic's own
// subcategories instead of desks. Add a topic here and it gets its own weekly (analyze:weekly -- --topic <key>).
export const WEEKLY_TOPICS: Record<
  string,
  { label: string; scope: string; subcategories: Record<string, { label: string; about: string }> }
> = {
  ai: {
    label: 'AI',
    scope: 'ai',
    subcategories: {
      capability: {
        label: 'Capability',
        about:
          'new models and releases, benchmarks and research results, compute and chips, products, funding and deals',
      },
      safety: {
        label: 'Safety',
        about:
          'alignment, incidents and failures, agents escaping control, evaluations, containment, the security of AI systems',
      },
      governance: {
        label: 'Governance',
        about: 'regulation, laws, lawsuits, standards, export controls, treaties, company policy',
      },
      misuse: {
        label: 'Misuse',
        about: 'attacks and fraud that use AI, deepfakes, disinformation, cyber and biological misuse',
      },
      labor: { label: 'Labor', about: 'jobs, layoffs, wages and the economic effects of AI' },
      sentiment: { label: 'Sentiment', about: 'public opinion, backlash, trust and culture around AI' },
    },
  },
};

// Places (docs/designs/map-places.md). OFF unless PLACES=on in .env: the code and the migration can be deployed everywhere first and the switch
// turned on after, and turned off again (what is stored stays). The numbers are first guesses, from a sample of 200 items.
export const PLACES = {
  enabled: process.env.PLACES === 'on',
  lookbackDays: Number(process.env.PLACES_LOOKBACK_DAYS ?? 30), // kept items that entered the analysis longer ago are left alone (about $4 to $5 for 30 days)
  batch: 10, // items per call
  itemChars: 900, // title and summary of one item sent to the model
  maxAttempts: 3, // bad answers for an item before it is given up (the partial index analyzable_items_places_idx says the same number)
  maxPlaces: 12, // places kept per item: more than this is a list, not a place
};

// Novelty (docs/designs/new-kind.md). OFF unless NOVELTY=on in .env, as PLACES: the code and the migration can be deployed first and the switch
// turned on after, and off again (what is stored stays). The first run embeds every kept item once (about $0.06 for 27,000).
export const NOVELTY = {
  enabled: process.env.NOVELTY === 'on',
  model: process.env.MODEL_EMBED ?? 'openai/text-embedding-3-small', // stored with every vector, so a second model can sit beside it
  dimensions: 512, // store/schema/novelty.ts: the size of the column
  batch: 100, // texts per embedding call
  itemChars: 900, // title and summary of one item sent to the model
  // Posts of subreddits nobody watches (docs/designs/unwatched-subreddits.md). OFF unless NOVELTY_UNWATCHED=on. Their raw text is embedded and
  // scored against the kept items; the most novel go to stage 1, the others stay set aside. Nothing goes to stage 1 until
  // NOVELTY_PROMOTE_BELOW is set: a similarity (0 to 1) under which a post is handed on, to be chosen by looking at real scores.
  // First posts of 4chan threads, no model judging them (docs/designs/chan-new.md). OFF unless NOVELTY_CHAN=on. They are scored against the kept items and
  // against the earlier openers of the last compareDays days, and listed on the analysts' page /possibly-new/chan.
  chan: {
    enabled: process.env.NOVELTY_CHAN === 'on',
    perDay: Number(process.env.NOVELTY_CHAN_PER_DAY ?? 20_000), // embedded per UTC day, at most (about 4,000 openers a day are collected)
    lookbackDays: 14, // the first run embeds the openers of this many days
    compareDays: 14,
  },
  unwatched: {
    enabled: process.env.NOVELTY_UNWATCHED === 'on',
    perDay: Number(process.env.NOVELTY_UNWATCHED_PER_DAY ?? 60_000), // embedded per UTC day, at most
    promoteBelow: process.env.NOVELTY_PROMOTE_BELOW ? Number(process.env.NOVELTY_PROMOTE_BELOW) : null,
    promoteMaxPerBatch: Number(process.env.NOVELTY_PROMOTE_MAX_PER_BATCH ?? 3), // of a batch of 100, the most novel only
  },
};

export const COUNTRY_SCOPE = /^country:[A-Z]{3}$/; // ISO 3166-1 alpha-3, e.g. country:CHN

export const isValidScope = (s: string) => s in TOPIC_SCOPES || COUNTRY_SCOPE.test(s);

export const LIMITS = {
  triageBatch: 25, // items per triage call
  itemChars: 600, // text per item sent to a model
  concurrency: 6, // LLM calls in flight
};

// The item-by-item pipeline. Every number here is a first guess to be replaced by a measurement
// (docs/designs/analysis-pipeline.md, "Open questions").
export const PIPELINE = {
  maxItemAgeDays: 7, // an item published longer ago than this is skipped by the rules ('stale'): the reports are about recent days
  enqueueLookbackDays: 3, // items collected longer ago than this are never enqueued
  enqueueBatch: 2000, // items enqueued per kind per pass
  // Stage 1 and stage 2 count a bad answer against each item (QUEUE.maxAttempts, then `failed`), so the call itself asks the model
  // once: before this, one bad item cost up to 9 paid calls (3 in the call, 3 attempts). The reports and the rest keep their 3.
  // ANALYSIS_ANSWER_TRIES=3 brings back the old behaviour.
  answerTries: Number(process.env.ANALYSIS_ANSWER_TRIES ?? 1),

  // Which kind of item a worker takes next: the first kind in this list that has something waiting. By value, not by size:
  // when workers took "the kind with the biggest backlog", it was always Reddit comments (93% of the volume,
  // 0.6% of the yield), so 8,000 news items and 10,000 tweets waited and the digest was 62 comments out of 67 items.
  // A 4chan post (the first of a thread, or a reply) goes before the Reddit comments: it is one item in many, like a post.
  kindPriority: ['news_article', 'tweet', 'reddit_post', 'forum_comment', 'chan_post', 'reddit_comment'] as const,

  // 4chan posts (docs/designs/analysis-chan.md). OFF unless ANALYSIS_CHAN=on in .env: the code can be deployed everywhere first
  // and the switch turned on after, and turned off again (items already queued are still worked through).
  chan: {
    enabled: process.env.ANALYSIS_CHAN === 'on',
    // When the switch is first turned on (nothing of 4chan queued yet), only posts collected this recently are queued. The posts
    // stored before that (a first live sweep reads whole threads, some weeks old) are history, not what is happening now.
    firstRunLookbackHours: 6,
    threadChars: 300, // a reply is shown with its thread: the subject and this much of the opening post
    quoteChars: 200, // and with the post it answers (the >>12345 at its start), this much of it
  },

  // Comments of LessWrong and the EA Forum (collect/forums; their posts are news articles and are judged as such). OFF unless ANALYSIS_FORUMS=on in
  // .env, like 4chan: the code and migration 0027 can be deployed first, and the switch turned on once the reports and the API know the kind.
  // A forum comment is judged on its own, with its post's title and the start of its text as context; it is cheap (about 500 a day for both forums).
  forums: {
    enabled: process.env.ANALYSIS_FORUMS === 'on',
    firstRunLookbackHours: 24, // when first turned on, only comments collected this recently are queued
    postChars: 300, // a comment is shown with its post: the title and this much of the text
  },

  // A Reddit (or forum) comment is news for about a day: the daily report covers 24 hours, and a comment judged later than that misses its day. One older than this
  // when it is collected, or when stage 1 takes it, is skipped ('stale'). 0 turns it off. Without it, a backlog of old comments that stage 1 never reaches
  // (it takes the newest first) holds the daily report back for the full reportMaxWaitMinutes every day, and would show up in a later report as new.
  commentMaxAgeHours: Number(process.env.COMMENT_MAX_AGE_HOURS ?? 24),
  // Short comments under a post that stage 1 rejected are not sent to a model (docs/designs/comment-prefilter.md): measured on 14 days, a comment under a
  // rejected post that is under 100 characters was dropped from 31.7% of all comments and lost 0.66% of the comments that pass stage 1 and none that stage 2
  // finally kept. ON unless PREFILTER_COMMENTS=off. Every `auditEvery`-th comment (by queue id) that the rule would skip goes to stage 1 anyway: those can be
  // told from the rest afterwards (same rule, id % auditEvery = 0) and measure what the rule loses.
  commentPrefilter: {
    enabled: process.env.PREFILTER_COMMENTS !== 'off',
    maxChars: Number(process.env.PREFILTER_COMMENT_MAX_CHARS ?? 100), // a comment shorter than this (trimmed) is skipped
    auditEvery: Number(process.env.PREFILTER_AUDIT_EVERY ?? 50),
  },

  stage1Pass: 5, // stage 1: a relevant item needs at least this score to go to stage 2
  // A comment is 93% of the volume and 0.6% of what stage 2 passes (measured on one day: ~$120 of $168 spent on comments for 4% of the
  // ready items). So a comment scoring below this goes to stage 2 only if its post passed stage 1 (or is further on).
  commentOwnScore: 8,
  stage2Pass: 6, // stage 2: an item needs at least this importance to be in the report
  stage2Chars: 6000, // text of one item sent to stage 2
  stage2Batch: 1, // items per stage 2 call

  // Loops of each stage in this process. Each is one LLM call at a time, so these set how fast items drain and how
  // fast money is spent. Set ANALYSIS_STAGE1_WORKERS / ANALYSIS_STAGE2_WORKERS in .env and recreate the service.
  stage1Workers: Number(process.env.ANALYSIS_STAGE1_WORKERS ?? 2),
  stage2Workers: Number(process.env.ANALYSIS_STAGE2_WORKERS ?? 2),
  idleSeconds: 20, // wait of a worker that found nothing to do

  reportHourUtc: 6, // the report runs after this hour (UTC); the day it covers ends here
  reportMaxWaitMinutes: 120, // the report waits this long after the day ends for items still in stage 1 or 2
  reportItemsPerCall: 60, // items of one desk in one call of the report's map step
  // Which kept items of the day go in its report: every item stage 2 rated `bar` or more, and of those just under it (stage2Pass), the
  // ones stage 1 also scored high: `news` or more for a news article, `other` or more for anything else (tweets, posts, comments: their
  // stage 1 scores run higher). The report grows on a heavy day and shrinks on a quiet one. Before, it took the 600 most important items
  // of the day, so it had exactly 600 on most days (21 of 28, Nov 20–Dec 17) and its length said nothing about the day (#10). Over the
  // report windows of Nov 20–Dec 18 this rule takes 566 a day on average (340–840), about what the 600 cost.
  // An item with no desk at all (the report's "Other" section) is in at `noDesk`: stage 1 lets few of them through, so the section is small
  // and a 6 there (the UN left without a secretary-general, in the week measured) would otherwise be dropped (#13).
  reportPass: { bar: 7, news: 7, other: 8, noDesk: 6 },
  reportMaxItems: 1000, // a safety cap on one report (a backlog, a flood of near-duplicates): the most important first. Never reached in that month
  // The top of the daily report: every point whose severity (the highest importance among its items) is at the bar or above, so a heavy
  // day has a longer top. Never fewer than 6, the size the top had before it could vary: the 6 most severe when fewer reach the bar.
  // Never more than 20. (lib/top.ts)
  reportTop: { bar: 9, min: 6, max: 20 },

  // The weekly report is made from the daily digests (docs/designs/analysis-pipeline.md, "The weekly report"): once a week,
  // on this weekday (0 = Sunday) after this hour (UTC). It covers the 7 daily reports that end on the last one made.
  weeklyDayUtc: 5, // Friday
  weeklyHourUtc: 23,
  weeklyDays: 7,
  weeklyPointsPerCall: 150, // a desk with up to this many daily points is grouped and written in one call; a bigger one is grouped by headline first
  weeklyConcurrency: 4, // calls in flight inside the weekly job (storylines of a desk, and desks)
  weeklyTextPoints: 80, // points of one storyline whose text the writer sees (the rest are still linked)
  weeklyTopics: ['ai'] as string[], // topics that get a weekly of their own, made after the general one
  weeklyCitedItemsPerPoint: 4, // sources of each daily point shown to the call that writes a top storyline with citations
  weeklyBriefItemsPerStoryline: 3, // sources of each top storyline shown to the call that writes the week in brief
  weeklyListedPerDesk: 30, // storylines of a desk (the highest severity) shown to the call that writes the top
  // The top of the general weekly: 10 storylines in a usual week, more in a heavy one and fewer in a quiet one: scaled by how many
  // storylines reach the bar this week against the median of the 4 weeks before (twice as many as usual: 20). A plain bar does not work
  // here: measured on 8 weeks, 29 to 64 storylines were at 9 or more and 1 to 7 at 10. The model chooses them among the storylines at the
  // bar. The minimum, 8, is the 25th percentile of what the rule gives with none (28 seven-day windows to 2026-12-17): with 10, the base,
  // the top could never go down and stayed at 10 in half the weeks. Never more than 20. (lib/top.ts)
  weeklyTop: { bar: 9, base: 10, min: 8, max: 20, weeks: 4 },
  // The top of a topic's weekly: the same scaled rule against the topic's own weeks before. A plain bar does not work for AI: over the 4
  // weeks to 2026-12-11, 1 or 2 storylines a week were at 9 (a bar of 9 gave a top of 6 every week) and 15 to 30 at 8 (a bar of 8 would
  // give 20 most weeks). Scaled at 8 it would have been 9, 6, 5, 9 (and 12 twice in October). At most 16, room for a heavy week.
  weeklyTopicTop: { bar: 8, base: 6, min: 4, max: 16, weeks: 4 },
};

// Asks (docs/designs/twitter-ask.md). The numbers are the design's suggested defaults: each one is open.
export const ASK = {
  maxTweets: 10_000, // distinct tweets in one ask; more is refused when it is made (about $0.74 at the limit)
  batch: 25, // tweets per filter call
  summaryMax: 400, // the newest passed tweets the one summary call reads
  defaultDays: 7,
  maxDays: 30,
  leaseSeconds: 5 * 60, // a worker owns an ask this long; a dead worker's ask is taken over after it
  maxAttempts: 3, // bad answers (or steps that judged nothing) in a row before the ask fails
  tweetChars: 600, // text of one tweet sent to a model
  // The estimate shown when an ask is made: measured over 89,046 stage 1 calls and the cost of the report's calls.
  filterCallUsd: 0.00155,
  summaryUsd: 0.12,
};

// Event lookup (docs/designs/event-lookup.md): "this happened, what do we have about it?". The description is embedded and the kept items of the
// last days are searched by meaning (their vectors) and by words; one model call (MODELS.askSummary) writes the answer from what was found.
export const LOOKUP = {
  defaultDays: 3,
  maxDays: 30,
  minChars: 10, // a description shorter than this says too little to search for
  maxChars: 1_000,
  vectorTake: 60, // nearest items by meaning
  keywordTake: 40, // best items by words (names and places, which a vector can miss)
  // How close (cosine) an item must be. Measured on the real vectors: an unrelated description scores 0.27 to 0.31 against the
  // newest items, real matches 0.45 to 0.8. So an item needs at least minSimilarity, and to be within relativeBand of the best one found
  // (a precise description keeps only the close ones; a vague one, whose best is lower, keeps more). An item found by words may be wordSlack lower.
  minSimilarity: 0.35,
  relativeBand: 0.3,
  wordSlack: 0.1,
  maxItems: 50, // items the model reads, after the two searches are merged
  itemChars: 700, // title and summary of one item sent to the model
  maxTerms: 12, // words of the description used for the word search
  leaseSeconds: 5 * 60,
  maxAttempts: 3, // bad answers in a row before the lookup fails
};

// Links in tweets (analyze/lib/links.ts): the report follows the short links of the tweets it publishes, to link to the article.
export const LINKS = {
  maxHops: 5, // redirects followed (t.co leads to a shortener that leads to the article)
  timeoutMs: 8_000, // for one link, all its hops
  concurrency: 8, // links followed at the same time (they are on different sites)
  retryFailedAfterHours: 24, // a link that could not be followed is tried again after this
  // Not a browser's: shorteners answer a browser with a page that redirects by script, and a plain client with a 301.
  userAgent: 'curl/8.5.0',
};

// What one web search costs (Brave, about $5 per 1,000, 2026-10). Brave bills it and does not report it per call, so this is our own figure:
// every search writes it to the spend table, so the daily cap and Settings → Analysis see it.
export const WEB_SEARCH_USD = 0.005;

// The original source of an item that names an article but links to none (analyze/steps/originals.ts). Only runs when BRAVE_KEY is in .env.
export const ORIGINALS = {
  maxPerReport: 100, // items searched in one report (a search costs about $0.005 and the model call about as much again)
  results: 5, // web results shown to the model
  concurrency: 4,
  queryChars: 200, // the query is the first sentence of the item's summary, cut here
  snippetChars: 200, // what the model sees of a result's description
  kinds: ['tweet', 'reddit_comment', 'reddit_post'] as string[], // 4chan posts almost never cite an article
};

// A better source for the points of a report that list no good outlet (analyze/steps/better-sources.ts; the outlets: analyze/lib/outlets.ts).
export const BETTER_SOURCES = {
  minImportance: 7, // only points rated this or more are searched; a point is rated as the best of the sources it lists
  maxPerReport: 150, // points searched in one report (a search costs about $0.005; the model is called only when a good outlet is among the results)
  results: 10, // web results asked for; only the ones from good outlets reach the model
  freshness: 'pw' as const, // the search takes pages of the past week only, so an older event of the same kind is not found
  concurrency: 4,
  snippetChars: 200, // what the model sees of a result's description
  textChars: 600, // what the model sees of the point's text
};

// Shadow mode of the filter in front of stage 1 (docs/designs/comment-prefilter.md, analyze/steps/filter-shadow.ts): scores the Reddit comments that
// stage 1 has already judged, with sentinel_v2 on Modal, and saves the score next to the verdict. Nothing drops or changes. OFF unless FILTER_SHADOW=on.
export const FILTER_SHADOW = {
  enabled: process.env.FILTER_SHADOW === 'on',
  url: process.env.FILTER_URL ?? '', // the Modal endpoint (https://...modal.run), without /score
  key: process.env.FILTER_KEY ?? '', // the Modal secret sentinel-filter-key
  model: 'sentinel_v2', // stored with every score (filter_scores.model): the endpoint answers with the same name, and a mismatch is refused
  batch: 500, // comments per request (the endpoint takes up to 2000)
  perDay: Number(process.env.FILTER_SHADOW_PER_DAY ?? 100_000), // scored in the last 24 hours, at most: a bug cannot run up the GPU bill
  windowHours: 24, // only comments enqueued this recently, as the 24-hour rule for comments
  clipChars: 2000, // a comment is cut here, as in the training export
  timeoutMs: 120_000, // one request, including a cold start of the GPU
};

// The filter in front of stage 1, LIVE (analyze/steps/filter-live.ts, analyze/lib/comment-filter.ts, docs/designs/comment-prefilter.md). The filter-shadow worker
// scores the Reddit comments that wait for stage 1 (whose post has a verdict) in big batches, every few minutes (so the GPU on Modal is on for minutes, not all day),
// and skips the ones below `cut` (reason 'filter-low'). Stage 1 does not take a comment of a Reddit post until it has a score, or has waited `holdMinutes` (then it is
// asked as before: a dead worker or Modal never stops the pipeline). OFF unless COMMENT_FILTER=on, in the .env of BOTH the analyze service and the filter-shadow worker;
// needs FILTER_URL and FILTER_KEY. Every `auditEvery`-th comment (by queue id) that would be skipped is kept for stage 1, to measure the loss (afterwards: score < cut and
// id % auditEvery = 0). Cut 0.01 kept 99.7% of the comments that pass stage 1 and lost none of the 1,604 comments stage 2 approved over four weeks.
export const COMMENT_FILTER = {
  enabled: process.env.COMMENT_FILTER === 'on' && !!FILTER_SHADOW.url && !!FILTER_SHADOW.key,
  cut: Number(process.env.COMMENT_FILTER_CUT ?? 0.01), // a comment scoring below this is skipped
  auditEvery: Number(process.env.COMMENT_FILTER_AUDIT_EVERY ?? 20), // 1 in n of the would-be skipped is asked anyway; 0: none (not advised)
  holdMinutes: Number(process.env.COMMENT_FILTER_HOLD_MINUTES ?? 120), // stage 1 waits this long for a score before asking the comment unfiltered
  everyMinutes: Number(process.env.COMMENT_FILTER_EVERY_MINUTES ?? 15), // the worker wakes this often when nothing is left to score (each wake starts the GPU)
  perDay: Number(process.env.COMMENT_FILTER_PER_DAY ?? 800_000), // scored in 24 hours, at most: a bug cannot run up the GPU bill
};

// Early signals, daily (analyze/steps/early-signals.ts, docs/designs/early-signals.md): once a day, after the report's hour, for each country with a tagged community that had
// enough comments the day before, a model reads a sample of them and writes leads. OFF unless EARLY_SIGNALS=on. Costs OpenRouter credit (about $0.075 a country and day
// at the test run's prices), counted toward ANALYSIS_DAILY_CAP_USD.
export const SIGNALS = {
  enabled: process.env.EARLY_SIGNALS === 'on',
  prompt: PROMPTS.earlySignals,
  minComments: 500, // a country-day with fewer comments (of at least minChars) is not looked at
  minChars: 40,
  hourUtc: 6, // a day is looked at after it has ended and this hour has passed (UTC), as the daily report
  lookbackDays: 2, // days back to catch up on after an outage; older ones are left alone
  perHalf: 150, // the comments shown: this many with the highest stage 1 score, then this many by a fixed hash of the id
  clipChars: 400, // a comment is cut here
  keptMax: 40, // the report's items of the country shown to the model, the most important first
  keptDaysBefore: 2, // ... enqueued from this many days before the day
  maxLeads: 5, // the prompt's own limit; more than this in an answer are cut
};

// Deep research (docs/designs/deep-research.md): a question answered by several searches of the kept items and the web.
export const RESEARCH = {
  // How hard each model of a research run thinks: quality first, cost is tuned later (both were 'low').
  effort: { orchestrator: 'high', searcher: 'medium' } as { orchestrator: Effort; searcher: Effort },
  defaultDays: 7,
  maxDays: 30,
  minChars: 10, // a question shorter than this says too little
  maxChars: 1_000,
  minCapUsd: 0.03, // a run (or what is left of its cap after a failed attempt) below this cannot search and write
  leaseSeconds: 10 * 60, // a worker owns a run this long after its last step; a dead worker's run is taken over after it
  maxAttempts: 3, // bad answers in a row before the run fails
  maxActive: 3, // runs queued or working at once; a request for one more is refused (each costs money)
  itemsPerSearch: 10, // kept items one search_items call returns to the model (best matches first, shown newest first)
  itemChars: 500, // what the model reads of each item's summary in a search result (the lookup reads LOOKUP.itemChars)
  itemBodyChars: 6_000, // what read_item shows of an item's own text (a fetched news page can be much longer); about 1,500 tokens
  answerContextChars: 24_000, // what an answer to a question about a run may read of the report and the sources (about 6,000 tokens); the cited sources come first
  answerMaxQuestions: 20, // questions one run may be asked
  draftMaxChars: 20_000, // the longest document a person may paste or keep as their draft (about 5,000 tokens; the main model reads it again after each edit)
  answerMaxTokens: 1_200, // the longest answer
  sourceListChars: 5_000, // the most the list of what each key in the findings is (analyze/research/sources.ts) takes of the main model's context, per message
  webResults: 10, // web results one web_search call returns
  pageChars: 15_000, // what one read_page call shows of a page or a PDF (about 4,000 tokens); a longer one is read on with `from`
  snippetChars: 300, // what the model reads of a web result's description
  queryMaxChars: 300, // the longest search query a tool accepts
  readingChars: 700, // the longest reading of the question shown before the first search
  readingQuestions: 2, // the most the model may ask the person before it starts
  // Discussions: raw posts nobody reviewed (analyze/lib/find-talk.ts), searched by words and read thread by thread.
  talkResults: 10, // posts one search_discussions call returns
  talkTimeoutMs: 45_000, // the time one source's search may take; after it that source is left out of the result (measured: the first search after a quiet hour reads a week of posts from disk, 10 to 30 s; the next ones are warm)
  talkTake: 40, // candidates per source, before the posts that match too few of the words are dropped
  talkChars: 400, // what the model reads of a post's text
  threadComments: 30, // the comments of a Reddit thread one read_thread returns (the best scored); 4chan posts and tweet replies likewise
  threadChars: 300, // what the model reads of each comment or reply
  webSearchUsd: WEB_SEARCH_USD, // counted against the run's cap
  // The loop's limits. A run stops searching when its spend reaches cap minus a reserve for writing the report, so a run normally ends under its cap.
  maxRounds: 8, // (5 before the limits were opened up) times the main model is asked (the last one writes the report); one more than before, so a lead found in a discussion can be followed
  maxDelegates: 8, // searches the main model may start in one turn
  parallel: 4, // searches that run at the same time
  searcherTurns: 12, // times a searcher may ask for tools before it must write its findings
  searcherToolCalls: 25, // tool calls a searcher may make in all, searches and pages read (a web search costs $0.005; reading a page is free). It was 5: opened up so a searcher can follow a subject to its original sources
  sessionIdleDays: 7, // a supervised session that waits this long is closed: the report is written from what it has
  reserveShare: 0.25, // the share of the cap kept for the report
  minReserveUsd: 0.02,
};
