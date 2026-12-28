// What GET /trends does: it checks the input, works out the weeks, calls the store and checks the answer against its schema.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { badRequest } from '../lib/http';
import { TrendsResponse } from './schemas';
import type { TrendsStore } from './store';
import { buildTrends, lastWeeks, weekAfter } from './weeks';

const MAX_WEEKS = 26;
const TrendsQuery = z.object({ weeks: z.coerce.number().int().min(1).max(MAX_WEEKS).default(12) });

export function trendsController(store: TrendsStore, now: () => Date = () => new Date()) {
  return {
    trends: async (req: Request, res: Response) => {
      const query = TrendsQuery.safeParse(req.query);
      if (!query.success) return badRequest(res, z.prettifyError(query.error));
      const weeks = lastWeeks(query.data.weeks, now());
      const rows = weeks.length > 0 ? await store.counts(weeks[0]!, weekAfter(weeks.at(-1)!)) : [];
      res.json(TrendsResponse.parse(buildTrends(weeks, rows)));
    },
  };
}
