// Who is asking, from the cookie of a request: Better Auth looks the session up in the database (every request: there is no cache, so a role
// or a ban takes effect at once). A person an admin has banned is nobody, with a session or not.
import type { Authenticate } from './access';
import type { Auth } from './auth';
import { roleOf } from './roles';

export function betterAuthenticate(auth: Auth): Authenticate {
  return async (headers) => {
    const session = await auth.api.getSession({ headers });
    if (!session || session.user.banned) return null;
    const user = session.user;
    return { email: user.email.toLowerCase(), name: user.name, role: roleOf(user.role) };
  };
}
