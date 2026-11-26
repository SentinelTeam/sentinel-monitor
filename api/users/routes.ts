// The Users screen's routes (administrators only: api/auth/access.ts): who has signed in, which role each has, and who is banned.
//   GET   /users                  everyone who has signed in, newest first
//   PATCH /users/:id              { role: "reader" | "analyst" | "admin" }
//   POST  /users/:id/ban          { reason? } the person is nobody from now on, and their sessions end
//   POST  /users/:id/unban
// What an administrator cannot do, so that the system is never left without one: change or ban themselves. (The first administrator is made with
// `pnpm user:role`, api/auth/set-role-cli.ts; the same command is the way back in if the last one is lost.)
import express, { Router } from 'express';
import type { UserStore } from './store';
import { usersController } from './controller';

export function usersRouter(store: UserStore): Router {
  const c = usersController(store);
  const router = Router();
  router.use(express.json({ limit: '16kb' }));
  router.get('/', c.list);
  router.patch('/:id', c.setRole);
  router.post('/:id/ban', c.ban);
  router.post('/:id/unban', c.unban);
  return router;
}
