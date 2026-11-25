// The login (Better Auth), in the API: Google sign-in, open to anyone whose Google account has a verified address (what a person may then do is
// their role: roles.ts), sessions kept in our own database
// (store/schema/auth.ts, migration 0009_auth). The pages' server forwards the browser's requests to /api/auth/* here, so the cookies are
// ours and the browser never talks to the API.
//   BETTER_AUTH_URL      the address people use, e.g. https://monitor.sentinel-team.org (not the API's own): it makes the Google redirect,
//                        the cookies and the allowed origin right
//   BETTER_AUTH_SECRET   a secret for the session cookies (openssl rand -base64 32); without it Better Auth refuses to start in production
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   the Google OAuth client; its redirect URI is <BETTER_AUTH_URL>/api/auth/callback/google
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { bearer, deviceAuthorization } from 'better-auth/plugins';
import { eq } from 'drizzle-orm';
import { db } from '../../store/db';
import { authAccount, authDeviceCode, authSession, authUser, authVerification } from '../../store/schema';

// The one program that may ask for a code: the terminal reader (tui/login.ts sends the same name).
export const TUI_CLIENT_ID = 'sentinel-tui';

export function createAuth(env: Record<string, string | undefined> = process.env) {
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    // Our tables are the ones in store/schema/auth.ts (prefixed auth_); the adapter finds them by these names.
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: authUser,
        session: authSession,
        account: authAccount,
        verification: authVerification,
        deviceCode: authDeviceCode,
      },
    }),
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
    // The login of a terminal (docs: tui/README.md "Signing in"). The terminal asks for a code (POST /api/auth/device/code), the person opens
    // <BETTER_AUTH_URL>/device in a browser where they are signed in and approves it, and the terminal trades its code for a session
    // (POST /api/auth/device/token), which it then sends as `Authorization: Bearer <token>`: `bearer` reads that as the session cookie. The
    // session is the person's own, so their role and a ban hold for it as for the browser's.
    plugins: [
      bearer(),
      deviceAuthorization({
        verificationUri: '/device', // a page of the site (frontend/app/device)
        expiresIn: '10m',
        interval: '5s',
        validateClient: (clientId) => clientId === TUI_CLIENT_ID,
      }),
    ],
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID ?? '',
        clientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Anyone may make an account, if Google vouches for the address. A new person is a reader, and not banned, whatever the profile says;
          // an administrator gives more in Settings → Users, and the first administrator is made with `pnpm user:role` (set-role-cli.ts).
          before: async (user) => {
            if (!user.emailVerified)
              throw new APIError('FORBIDDEN', { message: 'Google has not verified this address.' });
            return { data: { ...user, role: 'reader', banned: false } };
          },
        },
      },
      session: {
        create: {
          // A person an admin has banned cannot sign in again (the ban also ends their sessions: api/users.ts).
          before: async (session) => {
            const [user] = await db
              .select({ banned: authUser.banned })
              .from(authUser)
              .where(eq(authUser.id, session.userId))
              .limit(1);
            if (user?.banned) throw new APIError('FORBIDDEN', { message: 'This account is not allowed in.' });
            return { data: session };
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
