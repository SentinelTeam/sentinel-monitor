// What the Users screen lets an administrator do to a row. The API refuses the same things (api/users.ts); this keeps the buttons off.
import type { ApiUser } from '../../api/contract';

export interface RowRights {
  role: boolean; // the role can be changed
  ban: boolean; // the person can be banned (or unbanned)
  why: string | null; // when not: why
}

export function rightsOn(user: ApiUser, myEmail: string): RowRights {
  if (user.email.toLowerCase() === myEmail.toLowerCase()) return { role: false, ban: false, why: 'you' };
  if (user.fixedAdmin) return { role: false, ban: false, why: 'an administrator set in .env (AUTH_ADMIN_EMAILS)' };
  return { role: true, ban: true, why: null };
}
