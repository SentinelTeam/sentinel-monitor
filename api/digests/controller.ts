// What each address of /digests does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { badRequest } from '../lib/http';
import { Digest, DigestList } from './schemas';
import type { DigestStore } from './store';

export function digestsController(store: DigestStore) {
  return {
    list: async (_req: Request, res: Response) => {
      res.json(DigestList.parse({ digests: await store.list() }));
    },
    get: async (req: Request<{ date: string }>, res: Response) => {
      const date = req.params.date;
      if (date !== 'latest' && !z.iso.date().safeParse(date).success)
        return badRequest(res, `bad date "${date}": use YYYY-MM-DD or latest`);
      const found = await store.get(date);
      if (!found)
        return void res.status(404).json({ error: date === 'latest' ? 'no digest yet' : `no digest for ${date}` });
      res.json(Digest.parse(found));
    },
  };
}
