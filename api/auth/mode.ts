// The only switch of the login that is not a secret: turning it off on a developer's machine. The login is off only when a machine says so twice:
// AUTH_MODE=off and NODE_ENV=development (`pnpm api:dev` sets the second). The services on the server set no NODE_ENV, so an AUTH_MODE=off left by
// mistake in a server's .env changes nothing. (Who may sign in, and what each person may do, is not configured: anyone with a verified Google account
// may sign in, and the role stored for them decides: api/auth/roles.ts.)
export const authDisabled = (env: Record<string, string | undefined> = process.env): boolean =>
  env.AUTH_MODE === 'off' && env.NODE_ENV === 'development';
