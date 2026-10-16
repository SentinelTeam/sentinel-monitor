// The Users screen's routes (administrators only: api/auth/access.ts): who has signed in, which role each has, and who is banned.
//   GET   /users                  everyone who has signed in, newest first
//   PATCH /users/:id              { role: "reader" | "analyst" | "admin" }
//   POST  /users/:id/ban          { reason? } the person is nobody from now on, and their sessions end
//   POST  /users/:id/unban
// What an administrator cannot do, so that nobody locks the system: change or ban themselves, or demote or ban an address of AUTH_ADMIN_EMAILS
// (that list says who is an administrator whatever is stored; it is changed in .env).
import { desc, eq } from 'drizzle-orm';
import express, { Router } from 'express';
import { z } from 'zod';
import { db } from '../store/db';
import { authSession, authUser } from '../store/schema';
import type { Me } from './auth/access';
import { isAdmin, type Policy } from './auth/policy';
import { ROLES, roleOf } from './auth/roles';
import { ApiUserList, type ApiUser } from './contract';

export interface UserStore {
  list(): Promise<ApiUser[]>;
  setRole(id: string, role: (typeof ROLES)[number]): Promise<'ok' | 'unknown' | 'fixed'>;
  ban(id: string, reason: string | null): Promise<'ok' | 'unknown' | 'fixed'>;
  unban(id: string): Promise<'ok' | 'unknown'>;
  // The email of a person, or null: for the rule that nobody changes or bans themselves.
  emailOf(id: string): Promise<string | null>;
}

export const dbUsers = (policy: Policy): UserStore => {
  const fixed = (email: string) => isAdmin(email, policy);
  const find = async (id: string) => (await db.select({ email: authUser.email }).from(authUser).where(eq(authUser.id, id)).limit(1))[0];
  return {
    async list() {
      const rows = await db.select().from(authUser).orderBy(desc(authUser.createdAt), desc(authUser.id)).limit(500);
      return rows.map((r) => ({
        id: r.id, email: r.email, name: r.name, role: roleOf(r.role), banned: r.banned, banReason: r.banReason,
        createdAt: r.createdAt.toISOString(), fixedAdmin: fixed(r.email),
      }));
    },
    async setRole(id, role) {
      const user = await find(id);
      if (!user) return 'unknown';
      if (fixed(user.email) && role !== 'admin') return 'fixed';
      await db.update(authUser).set({ role, updatedAt: new Date() }).where(eq(authUser.id, id));
      return 'ok';
    },
    async ban(id, reason) {
      const user = await find(id);
      if (!user) return 'unknown';
      if (fixed(user.email)) return 'fixed';
      // The person is nobody from the next request (api/auth/better.ts), and their sessions go, so that nothing is left to use.
      await db.transaction(async (tx) => {
        await tx.update(authUser).set({ banned: true, banReason: reason, updatedAt: new Date() }).where(eq(authUser.id, id));
        await tx.delete(authSession).where(eq(authSession.userId, id));
      });
      return 'ok';
    },
    async unban(id) {
      if (!(await find(id))) return 'unknown';
      await db.update(authUser).set({ banned: false, banReason: null, updatedAt: new Date() }).where(eq(authUser.id, id));
      return 'ok';
    },
    async emailOf(id) {
      return (await find(id))?.email ?? null;
    },
  };
};

// For a server with no database and for tests that do not care.
export const noUsers: UserStore = {
  list: async () => [],
  setRole: async () => 'unknown',
  ban: async () => 'unknown',
  unban: async () => 'unknown',
  emailOf: async () => null,
};

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const RoleBody = z.strictObject({ role: z.enum(ROLES) });
const BanBody = z.strictObject({ reason: z.string().trim().max(300).optional() });

export function usersRouter(store: UserStore): Router {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));

  router.get('/', async (_req, res) => {
    res.json(ApiUserList.parse({ users: await store.list() }));
  });

  // Not yourself, whatever the change.
  const isMe = async (id: string, me: Me) => (await store.emailOf(id))?.toLowerCase() === me.email;

  router.patch('/:id', async (req, res) => {
    const id = Id.safeParse(req.params.id);
    const body = RoleBody.safeParse(req.body);
    if (!id.success) return void res.status(400).json({ error: 'bad user id' });
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    if (await isMe(id.data, res.locals.me)) return void res.status(409).json({ error: 'you cannot change your own role' });
    const done = await store.setRole(id.data, body.data.role);
    if (done === 'unknown') return void res.status(404).json({ error: 'no such user' });
    if (done === 'fixed') return void res.status(409).json({ error: 'this address is an administrator in .env (AUTH_ADMIN_EMAILS): change it there' });
    res.json({ id: id.data, role: body.data.role });
  });

  router.post('/:id/ban', async (req, res) => {
    const id = Id.safeParse(req.params.id);
    const body = BanBody.safeParse(req.body ?? {});
    if (!id.success) return void res.status(400).json({ error: 'bad user id' });
    if (!body.success) return void res.status(400).json({ error: z.prettifyError(body.error) });
    if (await isMe(id.data, res.locals.me)) return void res.status(409).json({ error: 'you cannot ban yourself' });
    const done = await store.ban(id.data, body.data.reason || null);
    if (done === 'unknown') return void res.status(404).json({ error: 'no such user' });
    if (done === 'fixed') return void res.status(409).json({ error: 'this address is an administrator in .env (AUTH_ADMIN_EMAILS): remove it there first' });
    res.json({ id: id.data, banned: true });
  });

  router.post('/:id/unban', async (req, res) => {
    const id = Id.safeParse(req.params.id);
    if (!id.success) return void res.status(400).json({ error: 'bad user id' });
    if ((await store.unban(id.data)) === 'unknown') return void res.status(404).json({ error: 'no such user' });
    res.json({ id: id.data, banned: false });
  });

  return router;
}
