// What each address of /possibly-new and /possibly-new-chan does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { badRequest, kindsOf, unknownKind } from '../lib/http';
import { ChanNewResponse, PossiblyNewResponse } from './schemas';
import { CHAN_NEW, POSSIBLY_NEW, type NoveltyStore } from './store';

const MAX_DAYS = 30;
const PossiblyNewQuery = z.object({
  days: z.coerce.number().int().min(1).max(MAX_DAYS).default(7),
  kind: z.string().optional(), // as /items: one or more kinds separated by commas
  source: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const ChanNewQuery = z.object({
  days: z.coerce.number().int().min(1).max(MAX_DAYS).default(7),
  board: z.string().trim().max(20).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function possiblyNewController(store: NoveltyStore) {
  return {
    list: async (req: Request, res: Response) => {
      const query = PossiblyNewQuery.safeParse(req.query);
      if (!query.success) return badRequest(res, z.prettifyError(query.error));
      const { days, kind, source, limit } = query.data;
      const kinds = kindsOf(kind);
      if (kinds === 'unknown') return badRequest(res, unknownKind(kind));
      const found = await store.list({ days, kinds, source: source || undefined, limit });
      res.json(PossiblyNewResponse.parse({ days, ...POSSIBLY_NEW, items: found }));
    },
  };
}

export function chanNewController(store: NoveltyStore) {
  return {
    list: async (req: Request, res: Response) => {
      const query = ChanNewQuery.safeParse(req.query);
      if (!query.success) return badRequest(res, z.prettifyError(query.error));
      const { days, board, limit } = query.data;
      const found = await store.listChan({ days, board: board || undefined, limit });
      res.json(ChanNewResponse.parse({ days, ...CHAN_NEW, items: found }));
    },
  };
}
