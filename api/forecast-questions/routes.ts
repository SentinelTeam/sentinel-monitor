// Forecasting questions: yes/no questions about where a weekly report's top storylines are going, each with a deadline and a resolution rule.
//   GET /forecast-questions?week=2026-12-11     week: the last day of the weekly report (default: the latest week that has questions)
//   GET /forecast-questions?review=1            every question the job wrote for that week, unmarked, to rate (analysts and above)
//   PUT /forecast-questions/:id/rating          what the person asking thinks of a question: four marks from 1 to 5, and notes
//   GET /forecast-questions/scores             forecast scores and historical data for the performance page
//   GET /forecast-questions/models             available forecasting models

import express, { Router } from 'express';
import type { ForecastQuestionsStore } from './store';
import { forecastQuestionsController } from './controller';

export function forecastQuestionsRouter(store: ForecastQuestionsStore): Router {
  const c = forecastQuestionsController(store);
  const router = Router();

  router.get('/', c.week);
  router.get('/scores', c.scores);
  router.get('/models', c.models);
  router.put('/:id/rating', express.json({ limit: '20kb' }), c.rate);

  return router;
}
