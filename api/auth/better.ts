// Who is asking, from the cookie of a request: Better Auth looks the session up in the database. The list of who may sign in can shrink
// after someone did, so a session of an address that is no longer allowed is no session.
import type { Authenticate } from './access';
import type { Auth } from './auth';
import { isAdmin, isAllowed, type Policy } from './policy';

export function betterAuthenticate(auth: Auth, policy: Policy): Authenticate {
  return async (headers) => {
    const session = await auth.api.getSession({ headers });
    if (!session || !isAllowed(session.user.email, policy)) return null;
    // Roles are not stored yet (the next commit): everyone let in is an analyst, as before roles existed, and the addresses of AUTH_ADMIN_EMAILS are admins.
    return { email: session.user.email.toLowerCase(), name: session.user.name, role: isAdmin(session.user.email, policy) ? 'admin' : 'analyst' };
  };
}
