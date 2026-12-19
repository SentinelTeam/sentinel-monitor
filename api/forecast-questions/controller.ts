// What each address of /forecast-questions does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Me } from '../auth/access';
import { atLeast } from '../auth/roles';
import { badRequest } from '../lib/http';
import {
  ForecastModelsResponse,
  ForecastQuestionsResponse,
  ForecastRating,
  ForecastEvaluationResponse,
} from './schemas';
import type { ForecastQuestionsStore } from './store';

// Filters used by the forecast performance page.
const ForecastScoresQuery = z.object({
  model: z.string().trim().min(1),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  questionIds: z
    .string()
    .regex(/^(?:[1-9]\d*(?:,[1-9]\d*)*)?$/)
    .optional(),
});

export function forecastQuestionsController(store: ForecastQuestionsStore) {
  return {
    week: async (req: Request, res: Response) => {
      const week = typeof req.query.week === 'string' ? req.query.week : undefined;
      if (week !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(week)) return badRequest(res, 'week must be YYYY-MM-DD');
      const me = res.locals.me as Me | null | undefined;
      // A review shows questions the page does not (the baseline's, the dropped ones unmarked): for those who can rate them.
      const review = req.query.review === '1';
      if (review && !(me && atLeast(me.role, 'analyst')))
        return void res.status(403).json({ error: 'the review needs the analyst role' });
      res.json(ForecastQuestionsResponse.parse(await store.week(week, { rater: me?.email, review })));
    },

    // The gate lets only analysts and above change anything here (api/auth/access.ts), so there is always a person.
    rate: async (req: Request, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) return badRequest(res, 'the question is a number');
      const rating = ForecastRating.safeParse(req.body);
      if (!rating.success)
        return badRequest(
          res,
          'a rating is { interesting, original, verifiable, clear } from 1 to 5 or null, and notes',
        );
      const me = res.locals.me as Me;
      if (!(await store.rate(id, me.email, rating.data)))
        return void res.status(404).json({ error: 'no such question' });
      res.json(rating.data);
    },

    // Returns the scores needed to render the forecast performance page.
    scores: async (req: Request, res: Response) => {
      const query = ForecastScoresQuery.safeParse(req.query);

      if (!query.success) return badRequest(res, 'invalid forecast score filters');

      const { model, startDate, endDate, questionIds } = query.data;

      if (startDate && endDate && startDate > endDate)
        return badRequest(res, 'startDate must be before or equal to endDate');

      const ids = questionIds === undefined ? undefined : questionIds === '' ? [] : questionIds.split(',').map(Number);

      if (ids?.some((id) => !Number.isSafeInteger(id))) return badRequest(res, 'invalid question id');

      const result = await store.scores(model, {
        startDate,
        endDate,
        questionIds: ids,
      });

      res.json(ForecastEvaluationResponse.parse(result));
    },
    // Returns the available models for the performance page selector.
    models: async (req: Request, res: Response) => {
      res.json(ForecastModelsResponse.parse(await store.models()));
    },
  };
}
