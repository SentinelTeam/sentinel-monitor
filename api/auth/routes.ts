// Who is asking.
//   GET /me     who the cookie of the request belongs to: { email, name, role, admin }
// The sign-in itself (/api/auth/...) is Better Auth's own handler, mounted by api/app.ts.
import { Router } from 'express';
import { meController } from './controller';

export function meRouter(): Router {
  const c = meController();
  const router = Router();
  router.get('/', c.me);
  return router;
}
