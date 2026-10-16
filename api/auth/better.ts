// Who is asking, from the cookie of a request: Better Auth looks the session up in the database (every request: there is no cache, so a role
// or a ban takes effect at once). The list of who may sign in can shrink after someone did, so a session of an address that is no longer allowed
// is no session, and neither is the session of a person an admin has banned.
import type { Authenticate } from './access';
import type { Auth } from './auth';
import { isAdmin, isAllowed, type Policy } from './policy';
import { roleOf } from './roles';

export function betterAuthenticate(auth: Auth, policy: Policy): Authenticate {
  return async (headers) => {
    const session = await auth.api.getSession({ headers });
    if (!session || !isAllowed(session.user.email, policy)) return null;
    const user = session.user;
    if (user.banned) return null;
    let role = roleOf(user.role);
    // The addresses of AUTH_ADMIN_EMAILS are admins whatever is stored. The stored role is brought in line, so that an address added to the list
    // after the person first signed in is an admin in the Users screen too, and the person cannot be demoted from there.
    if (isAdmin(user.email, policy) && role !== 'admin') {
      await (await auth.$context).internalAdapter.updateUser(user.id, { role: 'admin' });
      role = 'admin';
    }
    return { email: user.email.toLowerCase(), name: user.name, role };
  };
}
