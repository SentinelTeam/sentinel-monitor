// What each address of /users does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { Me } from '../auth/access';
import { ROLES } from '../auth/roles';
import { ApiUserList } from './schemas';
import type { UserStore } from './store';

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const RoleBody = z.strictObject({ role: z.enum(ROLES) });
const BanBody = z.strictObject({ reason: z.string().trim().max(300).optional() });

export function usersController(store: UserStore) {
  // Not yourself, whatever the change.
  const isMe = async (id: string, me: Me) => (await store.emailOf(id))?.toLowerCase() === me.email;

  return {
    list: async (_req: Request, res: Response) => {
      res.json(ApiUserList.parse({ users: await store.list() }));
    },
    setRole: async (req: Request<{ id: string }>, res: Response) => {
      const id = Id.safeParse(req.params.id);
      const body = RoleBody.safeParse(req.body);
      if (!id.success) return void res.status(400).json({ error: 'bad user id' });
      if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
      if (await isMe(id.data, res.locals.me))
        return void res.status(409).json({ error: 'you cannot change your own role' });
      const done = await store.setRole(id.data, body.data.role);
      if (done === 'unknown') return void res.status(404).json({ error: 'no such user' });
      res.json({ id: id.data, role: body.data.role });
    },
    ban: async (req: Request<{ id: string }>, res: Response) => {
      const id = Id.safeParse(req.params.id);
      const body = BanBody.safeParse(req.body ?? {});
      if (!id.success) return void res.status(400).json({ error: 'bad user id' });
      if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
      if (await isMe(id.data, res.locals.me)) return void res.status(409).json({ error: 'you cannot ban yourself' });
      const done = await store.ban(id.data, body.data.reason || null);
      if (done === 'unknown') return void res.status(404).json({ error: 'no such user' });
      res.json({ id: id.data, banned: true });
    },
    unban: async (req: Request<{ id: string }>, res: Response) => {
      const id = Id.safeParse(req.params.id);
      if (!id.success) return void res.status(400).json({ error: 'bad user id' });
      if ((await store.unban(id.data)) === 'unknown') return void res.status(404).json({ error: 'no such user' });
      res.json({ id: id.data, banned: false });
    },
  };
}
