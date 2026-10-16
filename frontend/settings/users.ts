// What the Users screen lets an administrator do to a row. The API refuses the same things (api/users.ts); this keeps the buttons off.
import type { ApiUser } from '../../api/contract';

export interface RowRights {
  role: boolean; // the role can be changed
  ban: boolean; // the person can be banned (or unbanned)
  you: boolean; // the row is the administrator's own
}

// Nobody changes or bans themselves: that is what keeps at least one administrator.
export function rightsOn(user: ApiUser, myEmail: string): RowRights {
  const you = user.email.toLowerCase() === myEmail.toLowerCase();
  return { role: !you, ban: !you, you };
}
