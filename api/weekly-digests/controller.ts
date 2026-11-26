// What each address of /weekly-digests does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { WEEKLY_TOPICS } from '../../analyze/config';
import { badRequest } from '../lib/http';
import { WeeklyDigest, WeeklyDigestList } from './schemas';
import type { WeeklyDigestStore } from './store';

const topicOf = (q: unknown): string | undefined | 'bad' => {
  const t = typeof q === 'string' ? q : undefined;
  return t === undefined ? undefined : t in WEEKLY_TOPICS ? t : 'bad';
};

export function weeklyDigestsController(store: WeeklyDigestStore) {
  return {
    list: async (req: Request, res: Response) => {
      const topic = topicOf(req.query.topic);
      if (topic === 'bad') return badRequest(res, `unknown topic "${String(req.query.topic)}"`);
      res.json(WeeklyDigestList.parse({ digests: await store.list(topic) }));
    },
    get: async (req: Request<{ date: string }>, res: Response) => {
      const date = req.params.date;
      if (date !== 'latest' && !z.iso.date().safeParse(date).success)
        return badRequest(res, `bad date "${date}": use YYYY-MM-DD or latest`);
      const topic = topicOf(req.query.topic);
      if (topic === 'bad') return badRequest(res, `unknown topic "${String(req.query.topic)}"`);
      const found = await store.get(date, topic);
      if (!found)
        return void res
          .status(404)
          .json({ error: date === 'latest' ? 'no weekly digest yet' : `no weekly digest for the week ending ${date}` });
      res.json(WeeklyDigest.parse(found));
    },
  };
}
