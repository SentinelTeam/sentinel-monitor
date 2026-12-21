export function brierScore(probability: number, outcome: 0 | 1): number {
  if (!Number.isFinite(probability) || probability < 0 || probability > 100) {
    throw new Error('Probability must be between 0 and 100');
  }

  const p = probability / 100;
  return (p - outcome) ** 2;
}

export function combinedProbability(probabilities: number[]): number {
  if (probabilities.length !== 4) {
    throw new Error('Exactly four probabilities are required');
  }

  let sum = 0;

  for (const p of probabilities) {
    if (!Number.isFinite(p) || p < 0 || p > 100) {
      throw new Error('Probability must be between 0 and 100');
    }
    sum += p;
  }
  return sum / 4;
}

export interface Prediction {
  probability: number;
  outcome: 0 | 1;
}

export function averageBrierScore(predictions: Prediction[]): number {
  if (predictions.length === 0) {
    throw new Error('At least one prediction is required');
  }

  let sum = 0;

  for (const prediction of predictions) {
    sum += brierScore(prediction.probability, prediction.outcome);
  }

  return sum / predictions.length;
}

export function accuracy(predictions: Prediction[]): number {
  if (predictions.length === 0) {
    throw new Error('At least one prediction is required');
  }

  let correct = 0;

  for (const prediction of predictions) {
    // Give half credit to forecasts with no directional preference.
    if (prediction.probability === 50) {
      correct += 0.5;
    } else if (
      (prediction.probability > 50 && prediction.outcome === 1) ||
      (prediction.probability < 50 && prediction.outcome === 0)
    ) {
      correct++;
    }
  }

  return (correct / predictions.length) * 100;
}

export interface QuestionPredictions {
  questionId: number;
  probabilities: [number, number, number, number];
  outcome: 0 | 1;
}

export interface ScoreSummary {
  totalQuestions: number;
  brierScore: number | null;
  accuracy: number | null;
}

export function summarizePredictions(predictions: Prediction[]): ScoreSummary {
  if (predictions.length === 0) {
    return {
      totalQuestions: 0,
      brierScore: null,
      accuracy: null,
    };
  }

  return {
    totalQuestions: predictions.length,
    brierScore: averageBrierScore(predictions),
    accuracy: accuracy(predictions),
  };
}

export interface ForecastScores {
  version1: ScoreSummary;
  version2: ScoreSummary;
  version3: ScoreSummary;
  version4: ScoreSummary;
  combined: ScoreSummary;
}

export function evaluateForecasts(questions: QuestionPredictions[]): ForecastScores {
  const version1: Prediction[] = [];
  const version2: Prediction[] = [];
  const version3: Prediction[] = [];
  const version4: Prediction[] = [];
  const combined: Prediction[] = [];

  for (const q of questions) {
    version1.push({
      probability: q.probabilities[0],
      outcome: q.outcome,
    });

    version2.push({
      probability: q.probabilities[1],
      outcome: q.outcome,
    });

    version3.push({
      probability: q.probabilities[2],
      outcome: q.outcome,
    });

    version4.push({
      probability: q.probabilities[3],
      outcome: q.outcome,
    });

    combined.push({
      probability: combinedProbability(q.probabilities),
      outcome: q.outcome,
    });
  }

  return {
    version1: summarizePredictions(version1),
    version2: summarizePredictions(version2),
    version3: summarizePredictions(version3),
    version4: summarizePredictions(version4),
    combined: summarizePredictions(combined),
  };
}
