// Who is asking, from the cookie of a request: Better Auth looks the session up in the database. The list of who may sign in can shrink
// after someone did, so a session of an address that is no longer allowed is no session.
import type { Authenticate } from './access';
import type { Auth } from './auth';
import { isAdmin, isAllowed, type Policy } from './policy';

export function betterAuthenticate(auth: Auth, policy: Policy): Authenticate {
  return async (headers) => {
    const session = await auth.api.getSession({ headers });
    if (!session || !isAllowed(session.user.email, policy)) return null;
    return { email: session.user.email.toLowerCase(), name: session.user.name, admin: isAdmin(session.user.email, policy) };
  };
}
