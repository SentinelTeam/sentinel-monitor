// What each address of /models does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { badRequest } from '../lib/http';
import { ModelHosts, ModelList } from './schemas';
import type { HostStore } from './hosts';
import type { ModelStore } from './store';

export function modelsController(models: ModelStore, hostsOf: HostStore) {
  return {
    hosts: async (req: Request, res: Response) => {
      const model = typeof req.query.model === 'string' ? req.query.model : '';
      if (!(await models()).some((m) => m.id === model)) return badRequest(res, `unknown model "${model}"`);
      res.json(ModelHosts.parse(await hostsOf(model)));
    },
    list: async (_req: Request, res: Response) => {
      res.json(ModelList.parse({ models: await models() }));
    },
  };
}
