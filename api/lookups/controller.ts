// What each address of /lookups does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { LOOKUP } from '../../analyze/config';
import { badRequest as bad } from '../lib/http';
import { Lookup, LookupCreated, LookupList } from './schemas';
import type { LookupStore } from './store';

const Body = z.strictObject({
  description: z.string().trim().min(LOOKUP.minChars).max(LOOKUP.maxChars),
  days: z.number().int().min(1).max(LOOKUP.maxDays).default(LOOKUP.defaultDays),
});

export function lookupsController(store: LookupStore) {
  return {
    list: async (_req: Request, res: Response) => {
      res.json(LookupList.parse({ lookups: await store.list(50) }));
    },
    get: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad lookup id "${req.params.id}"`);
      const found = await store.get(id);
      if (!found) return void res.status(404).json({ error: `no lookup ${id}` });
      res.json(Lookup.parse(found));
    },
    create: async (req: Request, res: Response) => {
      const body = Body.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      res.status(201).json(LookupCreated.parse(await store.create(body.data.description, body.data.days)));
    },
    cancel: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad lookup id "${req.params.id}"`);
      const r = await store.cancel(id);
      if (r === 'unknown') return void res.status(404).json({ error: `no lookup ${id}` });
      if (r === 'finished') return void res.status(409).json({ error: `lookup ${id} is already finished` });
      res.json({ id, status: 'cancelled' });
    },
  };
}
