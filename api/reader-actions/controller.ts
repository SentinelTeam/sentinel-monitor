// What the address of /reader-actions does: it checks the input and calls the store. The address itself is in routes.ts.
import type { Request, Response } from 'express';
import type { Me } from '../auth/access';
import { badRequest } from '../lib/http';
import { READER_ACTIONS, ReaderActionsBody } from './schemas';
import type { ReaderActionsStore } from './store';

export function readerActionsController(store: ReaderActionsStore) {
  return {
    // The gate lets only a person who is signed in write here (api/auth/access.ts), so there is always a person.
    record: async (req: Request, res: Response) => {
      const body = ReaderActionsBody.safeParse(req.body);
      if (!body.success)
        return badRequest(
          res,
          `send { client: "web" or "tui", actions: [{ action, target, headline, desk, items }] }, an action being one of ${READER_ACTIONS.join(', ')}`,
        );
      const me = res.locals.me as Me;
      await store.record(me.email, body.data);
      res.status(204).end();
    },
  };
}
