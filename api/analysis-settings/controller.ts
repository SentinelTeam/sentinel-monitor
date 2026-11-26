// What each address of /analysis-settings does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Me } from '../auth/access';
import type { HostStore } from '../models/hosts';
import type { ModelStore } from '../models/store';
import { AnalysisSettings, AnalysisUsage, SetModelBody } from './schemas';
import { analysisSettings, type SpendStore } from './settings';
import { isModelKey, type SettingsStore } from './store';
import { analysisUsage, type UsageStore } from './usage';

export function analysisSettingsController(
  store: SettingsStore,
  spend: SpendStore,
  usage: UsageStore,
  models: ModelStore,
  hostsOf: HostStore,
) {
  return {
    get: async (_req: Request, res: Response) => {
      res.json(AnalysisSettings.parse(analysisSettings(await spend(), await store.all())));
    },
    usage: async (_req: Request, res: Response) => {
      const [counted, spent] = await Promise.all([usage(), spend()]);
      res.json(AnalysisUsage.parse(analysisUsage(counted.rows, spent, counted.at)));
    },
    setModel: async (req: Request<{ key: string }>, res: Response) => {
      const key = req.params.key;
      if (!isModelKey(key)) return void res.status(404).json({ error: `no model setting "${key}"` });
      const body = SetModelBody.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
      const { model, hosts } = body.data;
      if (!(await models()).some((m) => m.id === model))
        return void res.status(400).json({ error: `"${model}" is not on the list of models these calls can use` });
      if (hosts?.length) {
        const known = new Set((await hostsOf(model)).hosts.map((h) => h.name));
        const unknown = hosts.filter((h) => !known.has(h));
        if (unknown.length) return void res.status(400).json({ error: `${model} has no host ${unknown.join(', ')}` });
      }
      const me = res.locals.me as Me;
      await store.set(key, model, hosts, me.email);
      res.json({ key, model, hosts });
    },
    clearModel: async (req: Request<{ key: string }>, res: Response) => {
      const key = req.params.key;
      if (!isModelKey(key)) return void res.status(404).json({ error: `no model setting "${key}"` });
      await store.clear(key);
      res.json({ key });
    },
  };
}
