// The login (Better Auth), in the API: Google sign-in for the people allowed in (policy.ts), sessions kept in our own database
// (store/schema/auth.ts, migration 0009_auth). The pages' server forwards the browser's requests to /api/auth/* here, so the cookies are
// ours and the browser never talks to the API.
//   BETTER_AUTH_URL      the address people use, e.g. https://monitor.sentinel-team.org (not the API's own): it makes the Google redirect,
//                        the cookies and the allowed origin right
//   BETTER_AUTH_SECRET   a secret for the session cookies (openssl rand -base64 32); without it Better Auth refuses to start in production
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   the Google OAuth client; its redirect URI is <BETTER_AUTH_URL>/api/auth/callback/google
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { db } from '../../store/db';
import { authAccount, authSession, authUser, authVerification } from '../../store/schema';
import { googleDomainHint, isAdmin, isAllowed, readPolicy } from './policy';

export function createAuth(env: Record<string, string | undefined> = process.env) {
  const policy = readPolicy(env);
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    // Our tables are the ones in store/schema/auth.ts (prefixed auth_); the adapter finds them by these names.
    database: drizzleAdapter(db, { provider: 'pg', schema: { user: authUser, session: authSession, account: authAccount, verification: authVerification } }),
    // The tokens Google hands over are not needed after the sign-in, but Better Auth keeps them: keep them encrypted.
    account: { encryptOAuthTokens: true },
    // Our own columns of the user (store/schema/auth.ts): the role, and the ban. `input: false`: nobody can set them by signing up or updating their profile.
    user: {
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'reader', input: false },
        banned: { type: 'boolean', required: false, defaultValue: false, input: false },
        banReason: { type: 'string', required: false, input: false },
      },
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID ?? '',
        clientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
        hd: googleDomainHint(policy),
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Nobody outside the policy gets an account, and Google must vouch for the address. A new person is a reader; the addresses of
          // AUTH_ADMIN_EMAILS start as admins (they are admins whatever is stored: api/auth/better.ts). Whatever the profile says, nobody starts banned.
          before: async (user) => {
            if (!user.emailVerified || !isAllowed(user.email, policy)) {
              throw new APIError('FORBIDDEN', { message: 'This account is not allowed in.' });
            }
            return { data: { ...user, role: isAdmin(user.email, policy) ? 'admin' : 'reader', banned: false } };
          },
        },
      },
      session: {
        create: {
          // A person an admin has banned cannot sign in again (the ban also ends their sessions: api/users.ts).
          before: async (session) => {
            const [user] = await db.select({ banned: authUser.banned }).from(authUser).where(eq(authUser.id, session.userId)).limit(1);
            if (user?.banned) throw new APIError('FORBIDDEN', { message: 'This account is not allowed in.' });
            return { data: session };
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
