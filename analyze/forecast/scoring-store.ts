// Retrieves forecast data from the database, filters and groups questions,
// and calculates overall, individual, and historical scores.
// All four versions and the combined forecast are evaluated on the same
// set of resolved questions to ensure a fair comparison.
// Scores are calculated on demand without storing them in the database.

import { client as sql } from '../../store/db';
import { evaluateForecasts, type QuestionPredictions, type ForecastScores } from './scoring';

export interface ForecastRow {
  questionId: number;
  title: string;
  createdDate: string;
  version: number | null;
  probability: number | null;
  outcome: 'yes' | 'no' | 'cant_tell' | null;
}

export async function getForecastRows(model: string, filters: ForecastFilters = {}): Promise<ForecastRow[]> {
  return await sql<ForecastRow[]>`
        SELECT
            q.id::int AS "questionId",
            q.title,
            (q.created_at AT TIME ZONE 'UTC')::date::text AS "createdDate",
            f.version::int,
            f.probability::float8,
            x.outcome
        FROM forecast_questions q
        JOIN forecast_runs r ON r.id = q.run_id
        LEFT JOIN question_forecasts f
            ON f.question_id = q.id
            AND f.model = ${model}
        LEFT JOIN question_resolutions x
            ON x.question_id = q.id
        WHERE q.kept
            AND NOT r.backfilled
            ${
              filters.startDate ? sql`AND (q.created_at AT TIME ZONE 'UTC')::date >= ${filters.startDate}::date` : sql``
            }
            ${filters.endDate ? sql`AND (q.created_at AT TIME ZONE 'UTC')::date <= ${filters.endDate}::date` : sql``}
            ${filters.questionIds !== undefined ? sql`AND q.id = ANY(${filters.questionIds}::bigint[])` : sql``}
        ORDER BY q.id, f.version
    `;
}

export interface ForecastFilters {
  startDate?: string;
  endDate?: string;
  questionIds?: number[];
}

export interface PreparedForecasts {
  questions: QuestionPredictions[];
  totalQuestions: number;
  unresolved: number;
  cantTell: number;
  incomplete: number;
}

export function prepareForecasts(rows: ForecastRow[]): PreparedForecasts {
  const grouped = new Map<number, ForecastRow[]>();

  for (const row of rows) {
    if (!grouped.has(row.questionId)) {
      grouped.set(row.questionId, []);
    }

    grouped.get(row.questionId)!.push(row);
  }

  const result: PreparedForecasts = {
    questions: [],
    totalQuestions: grouped.size,
    unresolved: 0,
    cantTell: 0,
    incomplete: 0,
  };

  for (const [questionId, forecasts] of grouped) {
    const outcome = forecasts[0]?.outcome ?? null;

    if (outcome === null) {
      result.unresolved++;
      continue;
    }

    if (outcome === 'cant_tell') {
      result.cantTell++;
      continue;
    }

    const p1 = forecasts.find((f) => f.version === 1)?.probability;
    const p2 = forecasts.find((f) => f.version === 2)?.probability;
    const p3 = forecasts.find((f) => f.version === 3)?.probability;
    const p4 = forecasts.find((f) => f.version === 4)?.probability;

    if (p1 == null || p2 == null || p3 == null || p4 == null) {
      result.incomplete++;
      continue;
    }

    result.questions.push({
      questionId,
      probabilities: [p1, p2, p3, p4],
      outcome: outcome === 'yes' ? 1 : 0,
    });
  }

  return result;
}

export interface ForecastEvaluation {
  model: string;
  totalQuestions: number;
  evaluated: number;
  unresolved: number;
  cantTell: number;
  incomplete: number;
  scores: ForecastScores;
  history: HistoricalScore[];
  questions: ForecastQuestionDetail[];
}

export async function getForecastScores(model: string, filters: ForecastFilters = {}): Promise<ForecastEvaluation> {
  const rows = await getForecastRows(model, filters);

  const prepared = prepareForecasts(rows);

  const scores = evaluateForecasts(prepared.questions);

  return {
    model,
    totalQuestions: prepared.totalQuestions,
    evaluated: prepared.questions.length,
    unresolved: prepared.unresolved,
    cantTell: prepared.cantTell,
    incomplete: prepared.incomplete,
    scores,
    questions: getQuestionDetails(rows, prepared.questions),
    history: getHistoricalScores(rows, prepared.questions),
  };
}

export interface ForecastQuestionDetail {
  questionId: number;
  title: string;
  createdDate: string;
  outcome: 'yes' | 'no' | 'cant_tell' | null;
  probabilities: [number, number, number, number] | null;
  scores: ForecastScores | null;
}

export function getQuestionDetails(rows: ForecastRow[], questions: QuestionPredictions[]): ForecastQuestionDetail[] {
  const evaluable = new Map<number, QuestionPredictions>();
  const details = new Map<number, ForecastQuestionDetail>();

  for (const q of questions) {
    evaluable.set(q.questionId, q);
  }

  for (const row of rows) {
    if (details.has(row.questionId)) {
      continue;
    }

    const question = evaluable.get(row.questionId);

    details.set(row.questionId, {
      questionId: row.questionId,
      title: row.title,
      createdDate: row.createdDate,
      outcome: row.outcome,
      probabilities: question ? question.probabilities : null,
      scores: question ? evaluateForecasts([question]) : null,
    });
  }

  return [...details.values()];
}

export interface HistoricalScore {
  date: string;
  scores: ForecastScores;
}
export function getHistoricalScores(rows: ForecastRow[], questions: QuestionPredictions[]): HistoricalScore[] {
  const dates = new Map<number, string>();
  const grouped = new Map<string, QuestionPredictions[]>();

  for (const row of rows) {
    dates.set(row.questionId, row.createdDate);
  }

  for (const question of questions) {
    const date = dates.get(question.questionId);

    if (date === undefined) {
      continue;
    }

    if (!grouped.has(date)) {
      grouped.set(date, []);
    }

    grouped.get(date)!.push(question);
  }

  const history: HistoricalScore[] = [];

  for (const [date, predictions] of grouped) {
    history.push({
      date,
      scores: evaluateForecasts(predictions),
    });
  }

  return history.sort((a, b) => a.date.localeCompare(b.date));
}

// Returns the models with stored forecasts for the performance page.
export async function getForecastModels(): Promise<string[]> {
  const rows = await sql<{ model: string }[]>`
        SELECT DISTINCT f.model
        FROM question_forecasts f
        JOIN forecast_questions q ON q.id = f.question_id
        JOIN forecast_runs r ON r.id = q.run_id
        WHERE q.kept
            AND NOT r.backfilled
            AND q.origin = 'pipeline'
            AND r.status = 'done'
        ORDER BY f.model
    `;

  return rows.map((row) => row.model);
}
