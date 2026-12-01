// The only switch of the login that is not a secret: turning it off on a developer's machine. The login is off only when a machine says so twice:
// AUTH_MODE=off and NODE_ENV=development (`pnpm api:dev` sets the second). On the server NODE_ENV is production (deploy/docker-compose.yml), so an
// AUTH_MODE=off left by mistake in a server's .env changes nothing. (Who may sign in, and what each person may do, is not configured: anyone with a verified Google account
// may sign in, and the role stored for them decides: api/auth/roles.ts.)
export const authDisabled = (env: Record<string, string | undefined> = process.env): boolean =>
  env.AUTH_MODE === 'off' && env.NODE_ENV === 'development';

// The secret that signs the session cookies. Better Auth has a default one, the same in every copy of the library, and uses it when none is set
// unless NODE_ENV is production. We never want it: with the login on, the API does not start without a secret of its own.
const LIBRARY_DEFAULT = 'better-auth-secret-12345678901234567890';
export function authSecret(env: Record<string, string | undefined> = process.env): string {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret === LIBRARY_DEFAULT) {
    throw new Error(
      'BETTER_AUTH_SECRET is not set. Make one with `openssl rand -base64 32` and put it in .env (deploy/README.md, "Quick start"). The API does not start without it.',
    );
  }
  return secret;
}
