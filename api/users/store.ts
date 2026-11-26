// Where the Users screen's people come from: Better Auth's tables (auth_user, auth_session). A change of role or a ban takes effect at the
// person's next request.
import { desc, eq } from 'drizzle-orm';
import { db } from '../../store/db';
import { authSession, authUser } from '../../store/schema';
import { ROLES, roleOf } from '../auth/roles';
import { type ApiUser } from './schemas';

export interface UserStore {
  list(): Promise<ApiUser[]>;
  setRole(id: string, role: (typeof ROLES)[number]): Promise<'ok' | 'unknown'>;
  ban(id: string, reason: string | null): Promise<'ok' | 'unknown'>;
  unban(id: string): Promise<'ok' | 'unknown'>;
  // The email of a person, or null: for the rule that nobody changes or bans themselves.
  emailOf(id: string): Promise<string | null>;
}

export const dbUsers = (): UserStore => {
  const find = async (id: string) =>
    (await db.select({ email: authUser.email }).from(authUser).where(eq(authUser.id, id)).limit(1))[0];
  return {
    async list() {
      const rows = await db.select().from(authUser).orderBy(desc(authUser.createdAt), desc(authUser.id)).limit(500);
      return rows.map((r) => ({
        id: r.id,
        email: r.email,
        name: r.name,
        role: roleOf(r.role),
        banned: r.banned,
        banReason: r.banReason,
        createdAt: r.createdAt.toISOString(),
      }));
    },
    async setRole(id, role) {
      const user = await find(id);
      if (!user) return 'unknown';
      await db.update(authUser).set({ role, updatedAt: new Date() }).where(eq(authUser.id, id));
      return 'ok';
    },
    async ban(id, reason) {
      const user = await find(id);
      if (!user) return 'unknown';
      // The person is nobody from the next request (api/auth/better.ts), and their sessions go, so that nothing is left to use.
      await db.transaction(async (tx) => {
        await tx
          .update(authUser)
          .set({ banned: true, banReason: reason, updatedAt: new Date() })
          .where(eq(authUser.id, id));
        await tx.delete(authSession).where(eq(authSession.userId, id));
      });
      return 'ok';
    },
    async unban(id) {
      if (!(await find(id))) return 'unknown';
      await db
        .update(authUser)
        .set({ banned: false, banReason: null, updatedAt: new Date() })
        .where(eq(authUser.id, id));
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
