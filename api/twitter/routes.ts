// The settings routes for Twitter: which accounts we follow and the lists they are in. Mounted by api/app.ts.
//   GET    /twitter/accounts                      every account: lists, tier, status, when it is checked next
//   POST   /twitter/accounts                      { usernames, list? } follow these, optionally in a list      (admins)
//   PATCH  /twitter/accounts/:username            { status: "active" | "paused" }                               (admins)
//   DELETE /twitter/accounts/:username            stop following; only if no tweet of it is stored              (admins)
//   GET    /twitter/lists                         every list with its members
//   POST   /twitter/asks                          { filter, summary, list | usernames, days? } a question over the tweets of a list
//   GET    /twitter/asks                          the asks made, newest first
//   GET    /twitter/asks/:id                      one ask: progress, the answer when done, the tweets that passed
//   DELETE /twitter/asks/:id                      cancel it
//   PUT    /twitter/lists/:name                   { usernames } the list holds exactly these accounts           (admins)
//   DELETE /twitter/lists/:name                   the accounts stay followed, without the list                   (admins)
// `usernames` is an array or one pasted text (one per line, commas or spaces; @name and x.com/name links are read).
// Who may do what is decided before a request gets here (api/app.ts, api/auth/access.ts): everyone signed in may read and start and cancel asks;
// the changes to accounts and lists (admins) are for the administrators.
import express, { Router } from 'express';
import type { AskStore } from './asks-store';
import type { TwitterStore } from './accounts-store';
import { badRequest as bad } from '../lib/http';
import { twitterController } from './controller';

export function twitterRouter(store: TwitterStore, asks: AskStore): Router {
  const c = twitterController(store, asks);
  const router = Router();
  router.use(express.json({ limit: '256kb' }));
  router.get('/accounts', c.listAccounts);
  router.get('/lists', c.listLists);
  router.get('/asks', c.listAsks);
  router.get('/asks/:id', c.getAsk);
  router.post('/asks', c.createAsk);
  router.delete('/asks/:id', c.cancelAsk);
  router.post('/accounts', c.addAccounts);
  router.patch('/accounts/:username', c.setAccountStatus);
  router.delete('/accounts/:username', c.removeAccount);
  router.put('/lists/:name', c.replaceList);
  router.delete('/lists/:name', c.removeList);
  // A body that is not JSON: say so, instead of the default HTML page.
  router.use(((err, _req, res, next) => {
    if (err && typeof err === 'object' && 'type' in err && String(err.type).startsWith('entity.'))
      return bad(res, 'the body must be JSON, up to 256 KB');
    next(err);
  }) as express.ErrorRequestHandler);
  return router;
}
