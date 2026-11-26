// What each address of /me does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import type { Me } from './access';
import { MeResponse } from './schemas';

export function meController() {
  return {
    me: (_req: Request, res: Response) => {
      const me = res.locals.me as Me | null;
      if (!me) return void res.status(401).json({ error: 'sign in first' });
      res.json(MeResponse.parse({ ...me, admin: me.role === 'admin' }));
    },
  };
}
