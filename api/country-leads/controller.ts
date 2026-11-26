// What each address of /country-leads does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { badRequest } from '../lib/http';
import { CountryLeadsResponse } from './schemas';
import type { CountryLeadsStore } from './store';

export function countryLeadsController(store: CountryLeadsStore) {
  return {
    day: async (req: Request, res: Response) => {
      const date = typeof req.query.date === 'string' ? req.query.date : undefined;
      if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return badRequest(res, 'date must be YYYY-MM-DD');
      res.json(CountryLeadsResponse.parse(await store.day(date)));
    },
  };
}
