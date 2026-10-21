// Set a person's role from the command line (set-role-cli.ts): how the first administrator is made, and the way back in if the last one is lost.
// Everything else about roles is done in Settings → Users (api/users.ts); this is for the one case where there is nobody to use that screen.
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../../store/db';
import { authUser } from '../../store/schema';
import { roleOf, type Role } from './roles';

export type RoleChange = { found: false } | { found: true; email: string; before: Role; after: Role };

// The person must have signed in once (that is what makes their row); the address is compared whatever its capitalisation.
export async function setRoleByEmail(email: string, role: Role): Promise<RoleChange> {
  const [user] = await db
    .select({ id: authUser.id, email: authUser.email, role: authUser.role })
    .from(authUser)
    .where(sql`lower(${authUser.email}) = ${email.trim().toLowerCase()}`)
    .limit(1);
  if (!user) return { found: false };
  await db.update(authUser).set({ role, updatedAt: new Date() }).where(eq(authUser.id, user.id));
  return { found: true, email: user.email, before: roleOf(user.role), after: role };
}

export async function listPeople(): Promise<{ email: string; role: Role; banned: boolean }[]> {
  const rows = await db
    .select({ email: authUser.email, role: authUser.role, banned: authUser.banned })
    .from(authUser)
    .orderBy(desc(authUser.createdAt))
    .limit(500);
  return rows.map((r) => ({ email: r.email, role: roleOf(r.role), banned: r.banned }));
}
