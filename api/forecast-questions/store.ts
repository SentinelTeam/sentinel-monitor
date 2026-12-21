// Forecasting questions: what analyze/forecast/job.ts wrote for a weekly report, and what reviewers think of each question.
// The page shows only the pipeline's questions; the baseline's are in the table for comparison and appear only in a review.
// Each question comes with its forecasts (question_forecasts) and, once resolved, its outcome (question_resolutions), except in a review.
import { client as sql } from '../../store/db';
import {
  ForecastQuestion,
  type ForecastQuestionsResponse,
  type ForecastRating,
  type OutcomeReading,
  type QuestionOutcome,
  type ForecastEvaluationResponse,
} from './schemas';

// Forecast scoring logic and filters used by the performance page.
import { getForecastScores, getForecastModels, type ForecastFilters } from '../../analyze/forecast/scoring-store';

import { evaluateForecasts } from '../../analyze/forecast/scoring';

export interface ForecastQuestionsStore {
  // Models available in the performance page selector.
  models(): Promise<string[]>;

  // Returns the scores and question details displayed on the forecast performance page.
  scores(model: string, filters?: ForecastFilters): Promise<ForecastEvaluationResponse>;

  /**
   * The questions of the weekly that ends on `weekEnd`; with none, of the latest week that has any. `rater` (an email) adds that person's
   * ratings. `review` gives every question the job wrote, unmarked, for a reviewer to rate.
   */
  week(weekEnd?: string, opts?: { rater?: string; review?: boolean }): Promise<ForecastQuestionsResponse>;

  /** Stores what `rater` thinks of a question, over what they said before. False when there is no such question. */
  rate(id: number, rater: string, rating: ForecastRating): Promise<boolean>;
}

// For tests that do not care.
export const noForecastQuestions: ForecastQuestionsStore = {
  // No models available in the empty store.
  models: async () => [],

  // Return an empty evaluation when no database store is available.
  scores: async (model) => ({
    model,
    totalQuestions: 0,
    evaluated: 0,
    unresolved: 0,
    cantTell: 0,
    incomplete: 0,
    scores: evaluateForecasts([]),
    questions: [],
    history: [],
  }),

  week: async (weekEnd, opts) => ({
    weekEnd: weekEnd ?? '',
    weeks: [],
    backfilled: false,
    review: !!opts?.review,
    questions: [],
  }),
  rate: async () => false,
};

// A resolution as stored, and as shown: a reader that failed is stored as { error } and shown as null; the searches it ran are left out.
type StoredReading = Partial<OutcomeReading> & { error?: string };
type StoredOutcome = Omit<QuestionOutcome, 'readings' | 'decision'> & {
  readings: StoredReading[];
  decision: StoredReading | null;
};

const shownReading = (r: StoredReading | null): OutcomeReading | null =>
  !r || r.error !== undefined || !r.outcome
    ? null
    : {
        outcome: r.outcome,
        explanation: r.explanation ?? '',
        weaknesses: r.weaknesses ?? '',
        evidence: (r.evidence ?? []).map((e) => ({ url: e.url, quote: e.quote, date: e.date ?? null })),
      };

const shownOutcome = (o: StoredOutcome): QuestionOutcome => ({
  ...o,
  readings: o.readings.map(shownReading),
  decision: shownReading(o.decision),
});

export const dbForecastQuestions: ForecastQuestionsStore = {
  // Models with stored forecasts for the performance page.
  models: getForecastModels,

  // Calculate scores on demand from the stored forecasts and resolutions.
  scores: getForecastScores,

  async week(weekEnd, opts = {}) {
    const review = !!opts.review;
    const weeks = (
      await sql<{ week: string }[]>`
        SELECT DISTINCT w.week_end::text AS week FROM forecast_runs r JOIN weekly_digests w ON w.id = r.weekly_digest_id
        WHERE r.status = 'done' ORDER BY 1`
    ).map((r) => r.week);

    const week = weekEnd ?? weeks.at(-1);
    if (!week) return { weekEnd: weekEnd ?? '', weeks, backfilled: false, review, questions: [] };

    const rows = await sql<(Record<string, unknown> & { backfilled: boolean })[]>`
      SELECT q.id::int, q.text_hash AS hash, q.storyline_headline AS storyline, q.title, q.background,
        q.window_start::text AS "windowStart", q.deadline::text, q.resolution, q.sources, q.used,
        ${review ? sql`NULL::boolean` : sql`q.kept`} AS kept,
        ${review ? sql`NULL::int` : sql`q.duplicate_of::int`} AS "duplicateOf",
        ${review ? sql`'[]'::jsonb` : sql`q.problems`} AS problems,
        ${review ? sql`NULL::jsonb` : sql`q.verdict`} AS verdict,
        ${
          review
            ? sql`'[]'::jsonb`
            : sql`COALESCE((
                SELECT jsonb_agg(jsonb_build_object('version', f.version, 'model', f.model, 'probability', f.probability, 'low', f.low,
                  'high', f.high, 'research', f.research, 'sources', f.sources, 'createdAt', to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                  'runs', (SELECT jsonb_agg((x->>'probability')::numeric) FROM jsonb_array_elements(f.runs) x),
                  'rationale', (SELECT x->>'rationale' FROM jsonb_array_elements(f.runs) x
                    ORDER BY abs((x->>'probability')::numeric - f.probability) LIMIT 1)) ORDER BY f.version, f.model)
                FROM question_forecasts f WHERE f.question_id = q.id), '[]'::jsonb)`
        } AS forecasts,
        ${
          review
            ? sql`NULL::jsonb`
            : sql`(SELECT jsonb_build_object('outcome', x.outcome, 'agreed', x.agreed, 'readings', x.readings, 'decision', x.decision,
                'createdAt', to_char(x.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
                FROM question_resolutions x WHERE x.question_id = q.id)`
        } AS outcome,
        CASE WHEN m.question_id IS NULL THEN NULL ELSE jsonb_build_object('interesting', m.interesting, 'original', m.original,
          'verifiable', m.verifiable, 'clear', m.clear, 'notes', m.notes) END AS "myRating",
        r.backfilled
      FROM forecast_questions q
      JOIN forecast_runs r ON r.id = q.run_id
      JOIN weekly_digests w ON w.id = r.weekly_digest_id
      LEFT JOIN forecast_question_ratings m ON m.question_id = q.id AND m.rater = ${opts.rater ?? null}
      WHERE w.week_end::text = ${week} AND w.topic IS NULL AND r.status = 'done'
        AND (${review} OR q.origin = 'pipeline')
      ORDER BY ${review ? sql`q.text_hash` : sql`q.kept DESC, q.id`}`;

    return {
      weekEnd: week,
      weeks,
      backfilled: rows.some((r) => r.backfilled),
      review,
      questions: rows.map(({ backfilled: _, outcome, ...q }) =>
        ForecastQuestion.parse({ ...q, outcome: outcome ? shownOutcome(outcome as StoredOutcome) : null }),
      ),
    };
  },

  async rate(id, rater, rating) {
    const rows = await sql`
      INSERT INTO forecast_question_ratings (question_id, rater, interesting, original, verifiable, clear, notes)
      SELECT q.id, ${rater}, ${rating.interesting}, ${rating.original}, ${rating.verifiable}, ${rating.clear}, ${rating.notes}
      FROM forecast_questions q WHERE q.id = ${id}
      ON CONFLICT (question_id, rater) DO UPDATE SET interesting = excluded.interesting, original = excluded.original,
        verifiable = excluded.verifiable, clear = excluded.clear, notes = excluded.notes, updated_at = now()
      RETURNING question_id`;
    return rows.length === 1;
  },
};
