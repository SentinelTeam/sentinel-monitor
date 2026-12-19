// The shapes of GET /forecast-questions.
import { z } from 'zod';

// What the verifier answered about a question (analyze/forecast/questions.ts). `probability` is its rough estimate of "yes", from 0 to 100:
// it helps judge the question and is not a forecast.
export const ForecastVerdict = z.strictObject({
  meaningful: z.enum(['bad', 'meh', 'good', 'great']),
  unambiguous: z.enum(['bad', 'meh', 'good', 'great']),
  resolvable: z.enum(['no', 'probably_no', 'probably_yes', 'yes']),
  probability: z.number(),
  reason: z.string(),
});
// What a reviewer thinks of a question: each mark from 1 (poor) to 5 (excellent), null while not given.
const Mark = z.number().int().min(1).max(5).nullable();
export const ForecastRating = z.strictObject({
  interesting: Mark, // would an analyst of global risks want to know the answer?
  original: Mark, // more than the obvious question about its storyline?
  verifiable: Mark, // on the deadline, could the answer be found in about ten minutes?
  clear: Mark, // would two people reading the rule agree on yes or no?
  notes: z.string().max(2000),
});
// A forecast of a question (analyze/forecast/versions.ts), made on the day the question was written. The same forecaster answers in
// versions that differ only in what it reads first: 1 nothing (the model alone), 2 the monitor's data, 3 the web, 4 both.
export const QuestionForecast = z.strictObject({
  version: z.number().int().min(1).max(4),
  model: z.string(),
  probability: z.number(), // in percent: the median of the runs
  low: z.number(), // the smallest run
  high: z.number(), // the largest run
  runs: z.array(z.number()), // every run's probability
  rationale: z.string(), // what the model wrote in the run nearest the median
  research: z.string(), // what it was given to read before forecasting: the monitor's report, the web's, both, or '' (version 1)
  sources: z.array(z.strictObject({ key: z.string(), what: z.string() })), // the items of ours the monitor's report cites
  createdAt: z.string(), // ISO
});
// How a question turned out, settled after its deadline (analyze/forecast/resolve.ts). Three readers settle it on their own; when they do
// not all give the same outcome a stronger model decides. Experimental: nobody has yet measured how often it is right.
const Outcome = z.enum(['yes', 'no', 'cant_tell']);
export const OutcomeReading = z.strictObject({
  outcome: Outcome,
  explanation: z.string(),
  weaknesses: z.string(), // where the reader itself says it could be wrong
  evidence: z.array(z.strictObject({ url: z.string(), quote: z.string(), date: z.string().nullable() })),
});
export const QuestionOutcome = z.strictObject({
  outcome: Outcome,
  agreed: z.boolean(), // every reader gave this outcome; false: the stronger model decided, and a person should check
  readings: z.array(OutcomeReading.nullable()), // one per reader, in order; null for a reader that gave no usable answer
  decision: OutcomeReading.nullable(), // the stronger model's reading; null when the readers agreed
  createdAt: z.string(), // ISO
});
export const ForecastQuestion = z.strictObject({
  id: z.number().int(),
  hash: z.string(), // sha256 of the title, the window and the resolution rule, as written
  storyline: z.string(), // the headline of the weekly's storyline it was written from
  title: z.string(), // the yes/no question
  background: z.string(),
  windowStart: z.string(), // YYYY-MM-DD
  deadline: z.string(),
  resolution: z.string(),
  sources: z.array(z.strictObject({ name: z.string(), url: z.string().nullable() })), // what settles it
  used: z.array(z.strictObject({ key: z.string(), what: z.string() })), // what it was written from
  // What the job concluded. All four are left out (null, null, [], null) in a review, so that the reviewer is not swayed.
  kept: z.boolean().nullable(), // false: the verifier dropped it, the code found a problem, or it repeats an earlier question
  duplicateOf: z.number().int().nullable(),
  problems: z.array(z.string()),
  verdict: ForecastVerdict.nullable(),
  forecasts: z.array(QuestionForecast), // by version; [] when it has none, and in a review
  outcome: QuestionOutcome.nullable(), // null while it is not resolved, and in a review
  myRating: ForecastRating.nullable(), // what the person asking thinks of it; null for a stranger, or when they have not rated it
});
export const ForecastQuestionsResponse = z.strictObject({
  weekEnd: z.string(), // the last day of the weekly report the questions are about; '' when there are none at all
  weeks: z.array(z.string()), // every week that has questions, oldest first: what the page's arrows move between
  backfilled: z.boolean(), // written after the fact, knowing what came later: a sample, never to be scored
  // The pipeline's questions, the kept ones first. In a review: every question the job wrote, the baseline's too, with nothing that says
  // where one came from or what the verifier thought, in an order that tells nothing (by hash).
  review: z.boolean(),
  questions: z.array(ForecastQuestion),
});
export type ForecastVerdict = z.infer<typeof ForecastVerdict>;
export type ForecastRating = z.infer<typeof ForecastRating>;
export type QuestionForecast = z.infer<typeof QuestionForecast>;
export type OutcomeReading = z.infer<typeof OutcomeReading>;
export type QuestionOutcome = z.infer<typeof QuestionOutcome>;
export type ForecastQuestion = z.infer<typeof ForecastQuestion>;
export type ForecastQuestionsResponse = z.infer<typeof ForecastQuestionsResponse>;

// Scores for each forecasting version and the combined forecast.
export const ForecastScoreSummary = z.strictObject({
  totalQuestions: z.number().int().nonnegative(),
  brierScore: z.number().min(0).max(1).nullable(),
  accuracy: z.number().min(0).max(100).nullable(),
});

export const ForecastScores = z.strictObject({
  version1: ForecastScoreSummary,
  version2: ForecastScoreSummary,
  version3: ForecastScoreSummary,
  version4: ForecastScoreSummary,
  combined: ForecastScoreSummary,
});

// Individual scores displayed on the forecast performance page.
const Probability = z.number().min(0).max(100);

export const ForecastQuestionDetail = z.strictObject({
  questionId: z.number().int(),
  title: z.string(),
  createdDate: z.string(),
  outcome: Outcome.nullable(),
  probabilities: z.tuple([Probability, Probability, Probability, Probability]).nullable(),
  scores: ForecastScores.nullable(),
});

// Performance of questions grouped by date.
export const HistoricalScore = z.strictObject({
  date: z.string(),
  scores: ForecastScores,
});

// All the data needed to render the forecast performance page.
export const ForecastEvaluationResponse = z.strictObject({
  model: z.string(),
  totalQuestions: z.number().int().nonnegative(),
  evaluated: z.number().int().nonnegative(),
  unresolved: z.number().int().nonnegative(),
  cantTell: z.number().int().nonnegative(),
  incomplete: z.number().int().nonnegative(),
  scores: ForecastScores,
  questions: z.array(ForecastQuestionDetail),
  history: z.array(HistoricalScore),
});

export type ForecastScoreSummary = z.infer<typeof ForecastScoreSummary>;
export type ForecastScores = z.infer<typeof ForecastScores>;
export type ForecastQuestionDetail = z.infer<typeof ForecastQuestionDetail>;
export type HistoricalScore = z.infer<typeof HistoricalScore>;
export type ForecastEvaluationResponse = z.infer<typeof ForecastEvaluationResponse>;

// Models available for forecast performance evaluation.
export const ForecastModelsResponse = z.array(z.string());

export type ForecastModelsResponse = z.infer<typeof ForecastModelsResponse>;
