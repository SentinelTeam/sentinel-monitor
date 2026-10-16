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
import { db } from '../../store/db';
import { authAccount, authSession, authUser, authVerification } from '../../store/schema';
import { googleDomainHint, isAllowed, readPolicy } from './policy';

export function createAuth(env: Record<string, string | undefined> = process.env) {
  const policy = readPolicy(env);
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    // Our tables are the ones in store/schema/auth.ts (prefixed auth_); the adapter finds them by these names.
    database: drizzleAdapter(db, { provider: 'pg', schema: { user: authUser, session: authSession, account: authAccount, verification: authVerification } }),
    // The tokens Google hands over are not needed after the sign-in, but Better Auth keeps them: keep them encrypted.
    account: { encryptOAuthTokens: true },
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
          // Nobody outside the policy gets an account, and Google must vouch for the address.
          before: async (user) => {
            if (!user.emailVerified || !isAllowed(user.email, policy)) {
              throw new APIError('FORBIDDEN', { message: 'This account is not allowed in.' });
            }
            return { data: user };
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
