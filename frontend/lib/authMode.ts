// Two small rules of the login that the pages' server needs. The rest of the login (who may sign in, who is an administrator, the
// sessions) is in the API (api/auth/).

// The login is off only on a developer's machine, on purpose, and only when it says so twice: AUTH_MODE=off (frontend/.env.local) and
// NODE_ENV=development (`next dev` sets it). `next start`, which the server runs, never does. The API has the same rule (api/auth/mode.ts).
export const authDisabled = (env: Record<string, string | undefined> = process.env): boolean =>
  env.AUTH_MODE === 'off' && env.NODE_ENV === 'development';

// Where to go after signing in: a path of this site, or the home page. Anything else (another site, "//evil.test", a scheme) is dropped,
// so a login link cannot send a person elsewhere.
export function safeNext(next: string | null | undefined, fallback = '/digest'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\') || /[\r\n]/.test(next))
    return fallback;
  return next;
}
