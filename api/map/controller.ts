// What each address of /map does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { badRequest } from '../lib/http';
import { tagLabel } from '../lib/tags';
import { MapCountryResponse, MapResponse } from './schemas';
import { CRITICAL_SOURCES, recentDays } from './level';
import { PLACE_KEY } from './place';
import type { MapStore } from './store';

const MAX_DAYS = 30;
const MapQuery = z.object({ days: z.coerce.number().int().min(1).max(MAX_DAYS).default(7) });
const CountryCode = z.string().regex(/^[A-Z]{3}$/);
const CountryQuery = MapQuery.extend({ place: z.string().regex(PLACE_KEY).optional() });

export function mapController(store: MapStore) {
  return {
    countries: async (req: Request, res: Response) => {
      const query = MapQuery.safeParse(req.query);
      if (!query.success) return badRequest(res, z.prettifyError(query.error));
      res.json(
        MapResponse.parse({
          days: query.data.days,
          criticalSources: CRITICAL_SOURCES,
          criticalDays: recentDays(query.data.days),
          countries: await store.countries(query.data.days),
        }),
      );
    },
    country: async (req: Request<{ code: string }>, res: Response) => {
      const code = CountryCode.safeParse(req.params.code);
      if (!code.success)
        return badRequest(res, `bad country code "${req.params.code}": use three capital letters, like IRN`);
      const query = CountryQuery.safeParse(req.query);
      if (!query.success) return badRequest(res, z.prettifyError(query.error));
      const { days, place } = query.data;
      const [found, places] = await Promise.all([
        store.items(code.data, days, 20, place ?? null),
        store.places(code.data, days, 30),
      ]);
      res.json(
        MapCountryResponse.parse({
          days,
          country: code.data,
          name: tagLabel(`country:${code.data}`),
          place: place ?? null,
          places,
          items: found,
        }),
      );
    },
  };
}
