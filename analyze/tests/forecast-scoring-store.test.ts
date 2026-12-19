import { describe, expect, it, vi } from 'vitest';

import { prepareForecasts, getQuestionDetails, getHistoricalScores, type ForecastRow } from '../forecast/scoring-store';

vi.mock('../../store/db', () => ({
  client: vi.fn(),
}));

function makeRows(
  questionId: number,
  probabilities: number[],
  outcome: ForecastRow['outcome'],
  createdDate = '2026-12-19',
): ForecastRow[] {
  return probabilities.map((probability, index) => ({
    questionId,
    title: `Question ${questionId}`,
    createdDate,
    version: index + 1,
    probability,
    outcome,
  }));
}

describe('prepareForecasts', () => {
  it('groups the four versions of each question', () => {
    const rows = [...makeRows(1, [40, 60, 70, 90], 'yes'), ...makeRows(2, [80, 60, 40, 20], 'no')];

    const result = prepareForecasts(rows);

    expect(result.totalQuestions).toBe(2);

    expect(result.questions).toEqual([
      {
        questionId: 1,
        probabilities: [40, 60, 70, 90],
        outcome: 1,
      },
      {
        questionId: 2,
        probabilities: [80, 60, 40, 20],
        outcome: 0,
      },
    ]);
  });

  it('excludes and counts non-evaluable questions', () => {
    const rows = [
      ...makeRows(1, [40, 60, 70, 90], 'yes'),
      ...makeRows(2, [40, 60, 70, 90], null),
      ...makeRows(3, [40, 60, 70, 90], 'cant_tell'),
      ...makeRows(4, [40, 60, 70], 'no'),
    ];

    const result = prepareForecasts(rows);

    expect(result.totalQuestions).toBe(4);
    expect(result.questions.length).toBe(1);
    expect(result.unresolved).toBe(1);
    expect(result.cantTell).toBe(1);
    expect(result.incomplete).toBe(1);
  });

  it('handles unordered versions and zero probabilities', () => {
    const rows = makeRows(1, [0, 60, 70, 90], 'yes');

    const result = prepareForecasts(rows.reverse());

    expect(result.questions[0]?.probabilities).toEqual([0, 60, 70, 90]);
  });

  it('handles questions without forecasts', () => {
    const rows: ForecastRow[] = [
      {
        questionId: 1,
        title: 'Question 1',
        createdDate: '2026-12-19',
        version: null,
        probability: null,
        outcome: 'yes',
      },
    ];

    const result = prepareForecasts(rows);

    expect(result.incomplete).toBe(1);
    expect(result.questions).toEqual([]);
  });

  it('handles an empty set of rows', () => {
    expect(prepareForecasts([])).toEqual({
      questions: [],
      totalQuestions: 0,
      unresolved: 0,
      cantTell: 0,
      incomplete: 0,
    });
  });
});

describe('getQuestionDetails', () => {
  it('returns individual scores for resolved questions', () => {
    const rows = makeRows(1, [40, 60, 70, 90], 'yes');
    const prepared = prepareForecasts(rows);

    const details = getQuestionDetails(rows, prepared.questions);

    expect(details.length).toBe(1);
    expect(details[0]?.questionId).toBe(1);
    expect(details[0]?.probabilities).toEqual([40, 60, 70, 90]);

    expect(details[0]?.scores?.version1.brierScore).toBeCloseTo(0.36);

    expect(details[0]?.scores?.combined.brierScore).toBeCloseTo(0.1225);
  });

  it('keeps excluded questions without scores', () => {
    const rows = makeRows(1, [40, 60, 70, 90], null);
    const prepared = prepareForecasts(rows);

    const details = getQuestionDetails(rows, prepared.questions);

    expect(details.length).toBe(1);
    expect(details[0]?.outcome).toBeNull();
    expect(details[0]?.scores).toBeNull();
  });
});

describe('getHistoricalScores', () => {
  it('groups scores by date and sorts them chronologically', () => {
    const rows = [
      ...makeRows(1, [40, 60, 70, 90], 'yes', '2026-12-19'),
      ...makeRows(2, [80, 60, 40, 20], 'no', '2026-12-19'),
      ...makeRows(3, [100, 100, 100, 100], 'yes', '2026-12-18'),
    ];

    const prepared = prepareForecasts(rows);

    const history = getHistoricalScores(rows, prepared.questions);

    expect(history.length).toBe(2);

    expect(history[0]?.date).toBe('2026-12-18');
    expect(history[0]?.scores.version1.brierScore).toBe(0);
    expect(history[0]?.scores.version1.totalQuestions).toBe(1);

    expect(history[1]?.date).toBe('2026-12-19');
    expect(history[1]?.scores.version1.brierScore).toBeCloseTo(0.5);

    expect(history[1]?.scores.version1.totalQuestions).toBe(2);
  });

  it('returns no history when no questions are evaluable', () => {
    const rows = makeRows(1, [40, 60, 70, 90], null);
    const prepared = prepareForecasts(rows);

    expect(getHistoricalScores(rows, prepared.questions)).toEqual([]);
  });
});
