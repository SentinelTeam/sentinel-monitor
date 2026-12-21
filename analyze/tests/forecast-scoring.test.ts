import { describe, expect, it } from 'vitest';
import {
  brierScore,
  combinedProbability,
  averageBrierScore,
  accuracy,
  evaluateForecasts,
  type QuestionPredictions,
} from '../forecast/scoring';

describe('brierScore', () => {
  it('returns zero for a perfect prediction', () => {
    expect(brierScore(100, 1)).toBe(0);
    expect(brierScore(0, 0)).toBe(0);
  });

  it('returns one for a completely wrong prediction', () => {
    expect(brierScore(100, 0)).toBe(1);
    expect(brierScore(0, 1)).toBe(1);
  });

  it('calculates the score for intermediate probabilities', () => {
    expect(brierScore(70, 1)).toBeCloseTo(0.09);
    expect(brierScore(70, 0)).toBeCloseTo(0.49);
    expect(brierScore(50, 1)).toBeCloseTo(0.25);
  });

  it('rejects invalid probabilities', () => {
    expect(() => brierScore(-10, 1)).toThrow();
    expect(() => brierScore(110, 0)).toThrow();
    expect(() => brierScore(NaN, 1)).toThrow();
    expect(() => brierScore(Infinity, 1)).toThrow();
  });
});

describe('combinedProbability', () => {
  it('averages the four probabilities', () => {
    expect(combinedProbability([40, 60, 70, 90])).toBe(65);
  });

  it('handles probabilities at the boundaries', () => {
    expect(combinedProbability([0, 0, 0, 0])).toBe(0);
    expect(combinedProbability([100, 100, 100, 100])).toBe(100);
  });

  it('requires exactly four probabilities', () => {
    expect(() => combinedProbability([])).toThrow();
    expect(() => combinedProbability([10, 20, 30])).toThrow();
    expect(() => combinedProbability([10, 20, 30, 40, 50])).toThrow();
  });

  it('rejects invalid probabilities', () => {
    expect(() => combinedProbability([10, 20, 30, 110])).toThrow();
    expect(() => combinedProbability([10, 20, 30, NaN])).toThrow();
  });
});

describe('averageBrierScore', () => {
  it('averages the scores of multiple predictions', () => {
    expect(
      averageBrierScore([
        { probability: 70, outcome: 1 },
        { probability: 40, outcome: 0 },
      ]),
    ).toBeCloseTo(0.125);
  });

  it('rejects an empty array', () => {
    expect(() => averageBrierScore([])).toThrow();
  });
});

describe('accuracy', () => {
  it('returns 100 when all predictions are correct', () => {
    expect(
      accuracy([
        { probability: 70, outcome: 1 },
        { probability: 30, outcome: 0 },
      ]),
    ).toBe(100);
  });

  it('returns zero when all predictions are wrong', () => {
    expect(
      accuracy([
        { probability: 30, outcome: 1 },
        { probability: 70, outcome: 0 },
      ]),
    ).toBe(0);
  });

  it('calculates the percentage of correct predictions', () => {
    expect(
      accuracy([
        { probability: 70, outcome: 1 },
        { probability: 70, outcome: 0 },
      ]),
    ).toBe(50);
  });

  it('gives half credit to 50 percent predictions regardless of outcome', () => {
    expect(accuracy([{ probability: 50, outcome: 1 }])).toBe(50);
    expect(accuracy([{ probability: 50, outcome: 0 }])).toBe(50);
  });

  it('rejects an empty array', () => {
    expect(() => accuracy([])).toThrow();
  });
});

describe('evaluateForecasts', () => {
  it('evaluates all four versions and the combined forecast', () => {
    const questions: QuestionPredictions[] = [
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
    ];

    const result = evaluateForecasts(questions);

    expect(result.version1.brierScore).toBeCloseTo(0.5);
    expect(result.version2.brierScore).toBeCloseTo(0.26);
    expect(result.version3.brierScore).toBeCloseTo(0.125);
    expect(result.version4.brierScore).toBeCloseTo(0.025);
    expect(result.combined.brierScore).toBeCloseTo(0.18625);

    expect(result.version1.accuracy).toBe(0);
    expect(result.version2.accuracy).toBe(50);
    expect(result.version3.accuracy).toBe(100);
    expect(result.version4.accuracy).toBe(100);
    expect(result.combined.accuracy).toBe(75);

    for (const summary of Object.values(result)) {
      expect(summary.totalQuestions).toBe(2);
    }
  });

  it('handles an empty set of questions', () => {
    const result = evaluateForecasts([]);

    for (const summary of Object.values(result)) {
      expect(summary.totalQuestions).toBe(0);
      expect(summary.brierScore).toBeNull();
      expect(summary.accuracy).toBeNull();
    }
  });
});
